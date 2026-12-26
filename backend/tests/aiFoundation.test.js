import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

process.env.NODE_ENV = "test";

const {
  AI_PROVIDER_TYPES,
  AI_DEFAULTS,
  parseAiConfig,
  getSafeAiStatus,
} = await import("../config/aiConfig.js");
const { parseEnv } = await import("../config/env.js");
const {
  AI_ERROR_CODES,
  AiProviderError,
  isAiProviderError,
  aiStructuredResponseSchema,
  askAthenaModelOutputSchema,
  parseAiRequest,
  parseStructuredOutput,
  buildBoundedPrompt,
  buildEvidenceCatalog,
  AI_CONTEXT_ALLOWLIST,
  ASSEMBLED_CONTEXT_LIMITS,
  CONTEXT_LIMITS,
  isSensitiveKey,
  sanitizeText,
  prepareAllowlistedContext,
  createAiProvider,
  validateProviderContract,
  createDisabledProvider,
  createMockProvider,
  createOllamaProvider,
} = await import("../services/ai/index.js");
const { buildOllamaFormatSchema } = await import(
  "../services/ai/providers/ollamaProvider.js"
);

const SAMPLE_REQUEST = Object.freeze({
  feature: "foundation-check",
  promptVersion: "v1",
  messages: [{ role: "user", content: "Summarize my planned work" }],
});

const VALID_OUTPUT = Object.freeze({
  summary: "You have two focused tasks planned today.",
  suggestions: [
    {
      title: "Start with the shortest task",
      rationale: "Builds early momentum.",
      priority: "high",
    },
  ],
  confidence: "high",
  warnings: [],
});

describe("AI M1-A — Configuration Validation", () => {
  it("defaults strictly to disabled provider and safe bounds", () => {
    const cfg = parseAiConfig({});
    assert.deepEqual(AI_PROVIDER_TYPES, ["disabled", "mock", "ollama"]);
    assert.equal(cfg.provider, AI_DEFAULTS.provider);
    assert.equal(cfg.provider, "disabled");
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.timeoutMs, 15000);
    assert.equal(cfg.maxOutputTokens, 512);
    assert.equal(cfg.temperature, 0.2);
    assert.equal(cfg.ollama.baseUrl, "http://127.0.0.1:11434");
    assert.equal(cfg.ollama.model, "qwen2.5:7b");
    assert.equal(Object.isFrozen(cfg), true);
    assert.equal(Object.isFrozen(cfg.ollama), true);
  });

  it("integrates with parseEnv without requiring AI availability for startup", () => {
    const parsed = parseEnv({ NODE_ENV: "development" });
    assert.equal(parsed.AI.provider, "disabled");
    assert.equal(parsed.AI.enabled, false);

    // Selecting mock or ollama still passes env validation with zero network checks
    const ollamaEnv = parseEnv({
      NODE_ENV: "development",
      AI_PROVIDER: "ollama",
      OLLAMA_BASE_URL: "http://127.0.0.1:11434/",
      OLLAMA_MODEL: "qwen2.5:7b",
    });
    assert.equal(ollamaEnv.AI.provider, "ollama");
    assert.equal(ollamaEnv.AI.enabled, true);
    assert.equal(ollamaEnv.AI.ollama.baseUrl, "http://127.0.0.1:11434");
  });

  it("rejects unsupported provider names and invalid settings", () => {
    assert.throws(
      () => parseAiConfig({ AI_PROVIDER: "openai" }),
      /AI_PROVIDER must be one of: disabled, mock, ollama/
    );
    assert.throws(
      () => parseEnv({ NODE_ENV: "development", AI_PROVIDER: "anthropic" }),
      /AI_PROVIDER must be one of: disabled, mock, ollama/
    );
    assert.throws(
      () => parseAiConfig({ AI_TIMEOUT_MS: "100" }),
      /AI_TIMEOUT_MS must be at least 500/
    );
    assert.throws(
      () => parseAiConfig({ AI_MAX_OUTPUT_TOKENS: "99999" }),
      /AI_MAX_OUTPUT_TOKENS must not exceed 4096/
    );
    assert.throws(
      () => parseAiConfig({ AI_TEMPERATURE: "2.5" }),
      /AI_TEMPERATURE must not exceed 2/
    );
    assert.throws(
      () => parseAiConfig({ OLLAMA_BASE_URL: "ftp://localhost:11434" }),
      /OLLAMA_BASE_URL must be a valid http:\/\/ or https:\/\/ URL/
    );
    assert.throws(
      () => parseAiConfig({ OLLAMA_BASE_URL: "http://user:pass@127.0.0.1:11434" }),
      /without embedded credentials/
    );
    assert.throws(
      () => parseAiConfig({ OLLAMA_MODEL: "bad model; rm -rf /" }),
      /OLLAMA_MODEL may only contain/
    );
  });

  it("exposes only non-sensitive status metadata", () => {
    const cfg = parseAiConfig({
      AI_PROVIDER: "ollama",
      OLLAMA_BASE_URL: "http://10.0.0.5:11434",
      OLLAMA_MODEL: "private-local-model:7b",
    });
    const status = getSafeAiStatus(cfg);
    assert.deepEqual(status, { enabled: true, provider: "ollama" });
    assert.equal(JSON.stringify(status).includes("10.0.0.5"), false);
    assert.equal(JSON.stringify(status).includes("private-local-model"), false);
  });
});

describe("AI M1-A — Provider Contract, Disabled & Mock Providers", () => {
  it("defaults createAiProvider to disabled and rejects unsupported providers", async () => {
    const defaultProvider = createAiProvider();
    assert.equal(defaultProvider.name, "disabled");
    assert.equal(defaultProvider.enabled, false);
    assert.equal(defaultProvider.model, null);

    await assert.rejects(
      () => defaultProvider.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_DISABLED &&
        err.statusCode === 503 &&
        err.retryable === false
    );

    assert.throws(
      () => createAiProvider({ provider: "unknown-cloud" }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED
    );

    assert.throws(
      () => validateProviderContract({ name: "broken", enabled: true }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED
    );
  });

  it("disabled provider fails closed with safe JSON serialization", async () => {
    const disabled = createDisabledProvider();
    try {
      await disabled.generateStructured(SAMPLE_REQUEST);
      assert.fail("Expected disabled provider to throw");
    } catch (err) {
      assert.equal(isAiProviderError(err), true);
      assert.deepEqual(err.toSafeJSON(), {
        code: "AI_DISABLED",
        message: "AI provider is disabled.",
        provider: "disabled",
        retryable: false,
      });
    }
  });

  it("mock provider returns deterministic, schema-validated results", async () => {
    const mock = createAiProvider({ provider: "mock" });
    assert.equal(mock.name, "mock");
    assert.equal(mock.enabled, true);

    const first = await mock.generateStructured(SAMPLE_REQUEST);
    const second = await mock.generateStructured(SAMPLE_REQUEST);

    assert.equal(first.provider, "mock");
    assert.equal(first.model, "deterministic-mock-v1");
    assert.deepEqual(first.output, second.output);
    assert.doesNotThrow(() =>
      aiStructuredResponseSchema.parse(first.output)
    );
  });

  it("mock provider rejects invalid requests, malformed output, and caller cancellations", async () => {
    const badOutputMock = createMockProvider({
      responseFactory: () => "not-json-at-all",
    });

    await assert.rejects(
      () => badOutputMock.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_MALFORMED_OUTPUT
    );

    await assert.rejects(
      () => badOutputMock.generateStructured({ messages: [] }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );

    // Pre-aborted signal
    const preAborted = new AbortController();
    preAborted.abort();
    const mock = createMockProvider();
    await assert.rejects(
      () => mock.generateStructured(SAMPLE_REQUEST, { signal: preAborted.signal }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_REQUEST_ABORTED &&
        err.statusCode === 499 &&
        err.retryable === false
    );

    // In-flight cancellation during delayed mock operation
    const inFlightController = new AbortController();
    const delayedMock = createMockProvider({ delayMs: 2000 });
    const startedAt = Date.now();
    setTimeout(() => inFlightController.abort(), 25);
    await assert.rejects(
      () => delayedMock.generateStructured(SAMPLE_REQUEST, { signal: inFlightController.signal }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_REQUEST_ABORTED &&
        err.retryable === false
    );
    assert.ok(Date.now() - startedAt < 500, "Cancellation should settle promptly without waiting for delayMs");
  });
});

describe("AI M1-A — Request & Structured Output Validation", () => {
  it("accepts strict JSON strings and valid objects", () => {
    const fromObject = parseStructuredOutput(VALID_OUTPUT);
    const fromJson = parseStructuredOutput(JSON.stringify(VALID_OUTPUT));
    assert.deepEqual(fromObject, fromJson);
    assert.equal(fromObject.summary, VALID_OUTPUT.summary);

    const customSchema = z.object({ ok: z.boolean() }).strict();
    assert.deepEqual(parseStructuredOutput('{"ok":true}', customSchema), { ok: true });
  });

  it("fails closed on empty, malformed, fenced, extra-key, or wrong-shape outputs", () => {
    const invalidInputs = [
      "",
      "   ",
      null,
      undefined,
      42,
      [],
      "{broken json",
      `\`\`\`json\n${JSON.stringify(VALID_OUTPUT)}\n\`\`\``,
      { ...VALID_OUTPUT, unexpectedField: "injected" },
      { suggestions: [] }, // missing required summary
      { summary: "ok", suggestions: [{ title: "missing rationale" }] },
    ];

    for (const candidate of invalidInputs) {
      assert.throws(
        () => parseStructuredOutput(candidate, aiStructuredResponseSchema, { provider: "mock" }),
        (err) =>
          isAiProviderError(err) &&
          err.code === AI_ERROR_CODES.AI_MALFORMED_OUTPUT &&
          !err.message.includes("injected") &&
          !err.message.includes("broken json")
      );
    }
  });

  it("rejects malformed requests with explicit AI_INVALID_REQUEST error", () => {
    assert.throws(
      () => parseAiRequest({ messages: [{ role: "admin", content: "hi" }] }),
      (err) => err instanceof AiProviderError && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.throws(
      () =>
        parseAiRequest({
          messages: [{ role: "user", content: "hi" }],
          extraKey: true,
        }),
      (err) => err instanceof AiProviderError && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
  });
});

describe("AI M1-A — Ollama Adapter (Mocked HTTP)", () => {
  it("sends non-streaming JSON chat request and validates structured output", async () => {
    const captured = [];
    const fakeFetch = async (url, init) => {
      captured.push({ url, init });
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            model: "qwen2.5:7b",
            prompt_eval_count: 120,
            eval_count: 45,
            message: {
              content: JSON.stringify(VALID_OUTPUT),
            },
          };
        },
      };
    };

    const provider = createAiProvider(
      parseAiConfig({
        AI_PROVIDER: "ollama",
        OLLAMA_BASE_URL: "http://127.0.0.1:11434",
        OLLAMA_MODEL: "qwen2.5:7b",
      }),
      { ollamaDeps: { fetchImpl: fakeFetch } }
    );

    const result = await provider.generateStructured({
      ...SAMPLE_REQUEST,
      context: { plannedCount: 2 },
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, "http://127.0.0.1:11434/api/chat");
    const sentBody = JSON.parse(captured[0].init.body);
    assert.equal(sentBody.model, "qwen2.5:7b");
    assert.equal(sentBody.stream, false);
    assert.equal(typeof sentBody.format, "object");
    assert.equal(sentBody.format.$schema, undefined);
    assert.equal(sentBody.format.type, "object");
    assert.equal(sentBody.format.additionalProperties, false);
    assert.equal(sentBody.format.properties.facts.maxItems, 10);
    assert.equal(sentBody.format.properties.suggestions.maxItems, 8);
    assert.equal(sentBody.options.temperature, 0.2);
    assert.equal(sentBody.options.num_predict, 512);
    assert.equal(sentBody.messages.length, 2);

    assert.equal(result.provider, "ollama");
    assert.equal(result.model, "qwen2.5:7b");
    assert.deepEqual(result.output, { ...VALID_OUTPUT, facts: [] });
    assert.deepEqual(result.usage, { inputTokens: 120, outputTokens: 45 });
  });

  it("sends Ask Athena JSON Schema bounds matching Zod and fails safely on unconvertible schemas", async () => {
    const captured = [];
    const fakeFetch = async (url, init) => {
      captured.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            model: "qwen2.5-coder:3b",
            done_reason: "stop",
            message: {
              content: JSON.stringify({
                summary: "Focus on your top task.",
                factRefs: ["today.unfinished_tasks"],
                suggestions: [
                  {
                    title: "Start task",
                    rationale: "High priority.",
                    priority: "high",
                    taskRefs: ["task:abc-1"],
                  },
                ],
                confidence: "high",
                warnings: [],
              }),
            },
            prompt_eval_count: 100,
            eval_count: 50,
          };
        },
      };
    };

    const provider = createOllamaProvider(
      { ollama: { model: "qwen2.5-coder:3b" } },
      { fetchImpl: fakeFetch }
    );
    const res = await provider.generateStructured(SAMPLE_REQUEST, {
      schema: askAthenaModelOutputSchema,
    });
    assert.equal(res.doneReason, "stop");
    assert.equal(captured.length, 1);

    const fmt = captured[0].format;
    assert.equal(typeof fmt, "object");
    assert.equal(fmt.$schema, undefined);
    assert.equal(fmt.additionalProperties, false);
    assert.equal(fmt.properties.facts, undefined);
    assert.equal(fmt.properties.factRefs.type, "array");
    assert.equal(fmt.properties.factRefs.maxItems, 10);
    assert.equal(fmt.properties.suggestions.type, "array");
    assert.equal(fmt.properties.suggestions.maxItems, 3);
    assert.equal(fmt.properties.suggestions.items.additionalProperties, false);
    assert.equal(fmt.properties.suggestions.items.properties.taskRefs.maxItems, 3);
    assert.equal(fmt.properties.warnings.maxItems, 5);
    assert.deepEqual(fmt.properties.confidence.enum, ["low", "medium", "high"]);

    // Strict Zod validation rejects 4 Ask Athena suggestions (cap is 3)
    const fourSuggestions = askAthenaModelOutputSchema.safeParse({
      summary: "Too many suggestions",
      factRefs: [],
      suggestions: [1, 2, 3, 4].map((n) => ({
        title: `Suggestion ${n}`,
        rationale: "Keep concise.",
        taskRefs: [],
      })),
      warnings: [],
    });
    assert.equal(fourSuggestions.success, false);
    assert.equal(fourSuggestions.error.issues[0].path[0], "suggestions");
    assert.equal(fourSuggestions.error.issues[0].code, "too_big");

    // Unsupported/non-object schema fails safely before invoking fetch
    let fetchCalls = 0;
    const guardProvider = createOllamaProvider({}, {
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("should not be called");
      },
    });
    await assert.rejects(
      () => guardProvider.generateStructured(SAMPLE_REQUEST, { schema: z.string() }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.throws(
      () => buildOllamaFormatSchema(null),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.equal(fetchCalls, 0);
  });

  it("handles malformed model JSON and schema failures strictly", async () => {
    const badJsonFetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return { message: { content: "Sure! Here is your plan: {invalid" } };
      },
    });
    const provider1 = createOllamaProvider({}, { fetchImpl: badJsonFetch });
    await assert.rejects(
      () => provider1.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_MALFORMED_OUTPUT
    );

    const nonJsonHttpFetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new SyntaxError("Unexpected token <");
      },
    });
    const provider2 = createOllamaProvider({}, { fetchImpl: nonJsonHttpFetch });
    await assert.rejects(
      () => provider2.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_MALFORMED_OUTPUT
    );
  });

  it("distinguishes pre-aborted signals, in-flight cancellations, and internal timeouts with listener cleanup", async () => {
    const trackSignalListeners = (controller) => {
      let active = 0;
      let added = 0;
      let removed = 0;
      const origAdd = controller.signal.addEventListener.bind(controller.signal);
      const origRemove = controller.signal.removeEventListener.bind(controller.signal);
      controller.signal.addEventListener = (...args) => {
        added += 1;
        active += 1;
        return origAdd(...args);
      };
      controller.signal.removeEventListener = (...args) => {
        removed += 1;
        active = Math.max(0, active - 1);
        return origRemove(...args);
      };
      return () => ({ added, removed, active });
    };

    const hangingFetch = (onSignal) => (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        if (onSignal) onSignal(signal);
        if (signal.aborted) {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          },
          { once: true }
        );
      });

    // 1. Pre-aborted external signal: fetch must NOT be invoked
    let preAbortFetchCalls = 0;
    const preAbortProvider = createOllamaProvider(
      { timeoutMs: 500 },
      {
        fetchImpl: async () => {
          preAbortFetchCalls += 1;
          throw new Error("Should never be called");
        },
      }
    );
    const preAbortedController = new AbortController();
    preAbortedController.abort();
    await assert.rejects(
      () =>
        preAbortProvider.generateStructured(SAMPLE_REQUEST, {
          signal: preAbortedController.signal,
        }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_REQUEST_ABORTED &&
        err.statusCode === 499 &&
        err.retryable === false
    );
    assert.equal(preAbortFetchCalls, 0);

    // 2. External cancellation during an in-flight request: aborts underlying signal & returns AI_REQUEST_ABORTED
    let seenInFlightSignal = null;
    const inFlightController = new AbortController();
    const getInFlightStats = trackSignalListeners(inFlightController);
    const inFlightProvider = createOllamaProvider(
      { timeoutMs: 5000 },
      {
        fetchImpl: hangingFetch((sig) => {
          seenInFlightSignal = sig;
          setTimeout(() => inFlightController.abort(), 20);
        }),
      }
    );
    let cancelErr;
    try {
      await inFlightProvider.generateStructured(SAMPLE_REQUEST, {
        signal: inFlightController.signal,
      });
      assert.fail("Expected cancellation error");
    } catch (err) {
      cancelErr = err;
    }
    assert.equal(isAiProviderError(cancelErr), true);
    assert.equal(cancelErr.code, AI_ERROR_CODES.AI_REQUEST_ABORTED);
    assert.equal(cancelErr.statusCode, 499);
    assert.equal(cancelErr.retryable, false);
    assert.equal(seenInFlightSignal?.aborted, true);
    assert.equal(getInFlightStats().active, 0);

    // 3. Internal provider timeout: aborts underlying signal & returns AI_PROVIDER_TIMEOUT
    let seenTimeoutSignal = null;
    const timeoutController = new AbortController();
    const getTimeoutStats = trackSignalListeners(timeoutController);
    const timeoutProvider = createOllamaProvider(
      { timeoutMs: 500 },
      {
        fetchImpl: hangingFetch((sig) => {
          seenTimeoutSignal = sig;
        }),
      }
    );
    let timeoutErr;
    try {
      await timeoutProvider.generateStructured(
        { ...SAMPLE_REQUEST, options: { timeoutMs: 500 } },
        { signal: timeoutController.signal }
      );
      assert.fail("Expected timeout error");
    } catch (err) {
      timeoutErr = err;
    }
    assert.equal(isAiProviderError(timeoutErr), true);
    assert.equal(timeoutErr.code, AI_ERROR_CODES.AI_PROVIDER_TIMEOUT);
    assert.equal(timeoutErr.statusCode, 504);
    assert.equal(timeoutErr.retryable, true);
    assert.equal(seenTimeoutSignal?.aborted, true);
    assert.equal(getTimeoutStats().active, 0);
    assert.notEqual(cancelErr.code, timeoutErr.code);

    // 4. Success path cleans up external abort listener
    const successController = new AbortController();
    const getSuccessStats = trackSignalListeners(successController);
    const okProvider = createOllamaProvider(
      { timeoutMs: 5000 },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async json() {
            return { model: "qwen2.5:7b", message: { content: JSON.stringify(VALID_OUTPUT) } };
          },
        }),
      }
    );
    await okProvider.generateStructured(SAMPLE_REQUEST, {
      signal: successController.signal,
    });
    assert.equal(getSuccessStats().active, 0);

    // 5. Network failure path cleans up external abort listener
    const errController = new AbortController();
    const getErrStats = trackSignalListeners(errController);
    const netErrProvider = createOllamaProvider(
      { timeoutMs: 5000 },
      {
        fetchImpl: async () => {
          throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
        },
      }
    );
    await assert.rejects(
      () =>
        netErrProvider.generateStructured(SAMPLE_REQUEST, {
          signal: errController.signal,
        }),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE
    );
    assert.equal(getErrStats().active, 0);
  });

  it("maps network failures, HTTP errors, and missing fetch explicitly", async () => {

    // Network failure / unreachable
    const offlineProvider = createOllamaProvider(
      {},
      {
        fetchImpl: async () => {
          throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
        },
      }
    );
    await assert.rejects(
      () => offlineProvider.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE &&
        err.retryable === true &&
        !err.message.includes("ECONNREFUSED")
    );

    // HTTP 503 unavailable
    const busyProvider = createOllamaProvider(
      {},
      {
        fetchImpl: async () => ({ ok: false, status: 503 }),
      }
    );
    await assert.rejects(
      () => busyProvider.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE &&
        err.statusCode === 503
    );

    // HTTP 400 provider error
    const badReqProvider = createOllamaProvider(
      {},
      {
        fetchImpl: async () => ({ ok: false, status: 400 }),
      }
    );
    await assert.rejects(
      () => badReqProvider.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_ERROR &&
        err.retryable === false
    );

    // Missing fetch
    const noFetchProvider = createOllamaProvider({}, { fetchImpl: null });
    await assert.rejects(
      () => noFetchProvider.generateStructured(SAMPLE_REQUEST),
      (err) =>
        isAiProviderError(err) &&
        err.code === AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE
    );
  });
});

describe("AI M1-A — Context Preparation & Allowlisting", () => {
  it("requires an explicit non-empty allowlist and rejects non-object inputs", () => {
    assert.throws(
      () => prepareAllowlistedContext({ title: "x" }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.throws(
      () => prepareAllowlistedContext({ title: "x" }, []),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.throws(
      () => prepareAllowlistedContext(["not", "an", "object"], ["0"]),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
  });

  it("drops unlisted fields and blocks sensitive auth/credential keys even if allowlisted", () => {
    const raw = {
      title: "  Write docs\u0000\u0007\r\n\r\n\r\nnow   ",
      priority: "high",
      unrelatedField: "should not be included",
      password: "super-secret-password",
      accessToken: "tok_123",
      csrf_token: "csrf_123",
      cookie: "sid=abc",
      headers: { authorization: "Bearer xyz" },
      email: "user@example.com",
      apiKey: "key_123",
      otpCode: "123456",
      DATABASE_URL: "postgresql://secret",
      nested: {
        keepMe: "visible",
        dropMe: "hidden",
        sessionId: "sess_999",
      },
    };

    const { context, meta } = prepareAllowlistedContext(raw, {
      title: { maxLength: 60 },
      priority: true,
      password: true,
      accessToken: true,
      csrf_token: true,
      cookie: true,
      headers: true,
      email: true,
      apiKey: true,
      otpCode: true,
      DATABASE_URL: true,
      nested: {
        allow: {
          keepMe: true,
          sessionId: true,
        },
      },
    });

    assert.deepEqual(context, {
      title: "Write docs\n\nnow",
      priority: "high",
      nested: {
        keepMe: "visible",
      },
    });

    assert.equal(isSensitiveKey("passwordHash"), true);
    assert.equal(isSensitiveKey("__proto__"), true);
    assert.equal(isSensitiveKey("priority"), false);
    assert.equal(meta.droppedKeys.includes("unrelatedField"), true);
    assert.equal(meta.droppedKeys.includes("nested.dropMe"), true);
    assert.equal(meta.excludedSensitiveKeys.includes("password"), true);
    assert.equal(meta.excludedSensitiveKeys.includes("accessToken"), true);
    assert.equal(meta.excludedSensitiveKeys.includes("nested.sessionId"), true);
    assert.equal(JSON.stringify(context).includes("super-secret"), false);
    assert.equal(JSON.stringify(context).includes("tok_123"), false);
    assert.equal(JSON.stringify(context).includes("user@example.com"), false);
  });

  it("drops nested objects that lack an explicit nested allowlist", () => {
    const { context, meta } = prepareAllowlistedContext(
      { task: { secretInside: "nope" }, count: 3 },
      ["task", "count"]
    );
    assert.deepEqual(context, { count: 3 });
    assert.equal(meta.droppedKeys.includes("task"), true);
  });

  it("enforces string truncation, array caps, key limits, byte budget, and rejects circular refs", () => {
    assert.equal(CONTEXT_LIMITS.maxTotalBytes, 8192);

    const longText = "a".repeat(200);
    const cleaned = sanitizeText(longText, 20);
    assert.equal(cleaned.value.length, 20);
    assert.equal(cleaned.truncated, true);

    const emojiBoundary = sanitizeText("ab😀cd", 3);
    assert.equal(emojiBoundary.value, "ab");
    assert.equal(emojiBoundary.truncated, true);

    const oversized = {
      first: "x".repeat(80),
      second: "y".repeat(80),
      third: "z".repeat(80),
      items: ["i1", "i2", "i3", "i4"],
    };

    const { context, meta } = prepareAllowlistedContext(
      oversized,
      {
        first: true,
        second: true,
        third: true,
        items: { maxItems: 2 },
      },
      { maxTotalBytes: 120, maxStringLength: 100, maxArrayLength: 10 }
    );

    assert.equal(meta.truncated, true);
    assert.ok(meta.byteLength <= 120);
    assert.equal(typeof context.first, "string");
    assert.equal(context.second, undefined);
    assert.equal(context.third, undefined);
    assert.deepEqual(context.items, ["i1", "i2"]); // array cap applied and fits remaining budget

    const limitedKeys = prepareAllowlistedContext(
      { a: 1, b: 2, c: 3 },
      ["a", "b", "c"],
      { maxKeys: 2 }
    );
    assert.deepEqual(Object.keys(limitedKeys.context), ["a", "b"]);
    assert.equal(limitedKeys.meta.truncated, true);

    const circular = { label: "loop" };
    circular.self = circular;
    assert.throws(
      () => prepareAllowlistedContext(circular, { label: true, self: { allow: { label: true } } }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
  });

  it("allows valid <=8192-byte Ask Athena context messages (>4000 chars) and isolates available_fact_ids", () => {
    const tasks = Array.from({ length: 15 }, (_, i) => ({
      id: `00000000-0000-0000-0000-0000000000${String(i).padStart(2, "0")}`,
      title: `Realistic user task number ${i} with normal title`,
      status: "todo",
      priority: "medium",
      estimatedMinutes: 30,
      dueDate: "2026-12-30",
      plannedDate: "2026-12-26",
      parentTaskId: null,
      isSubtask: false,
      isPlannedToday: true,
      isOverdue: false,
    }));
    const ctx = {
      factsMeta: {
        source: "athena_authenticated_context",
        factual: true,
        timezone: "Asia/Kolkata",
        productDate: "2026-12-26",
        asOf: "2026-12-26T03:57:34.000Z",
        focusWindowStart: "2026-12-20",
        focusWindowEnd: "2026-12-26",
        focusRangeDays: 7,
      },
      todayOverview: {
        counts: {
          plannedTasksToday: 15,
          completedTasksToday: 0,
          unfinishedTasksToday: 15,
          overdueTasks: 0,
          totalUnfinishedTasks: 15,
          scheduledBlocksToday: 0,
          routinesPlannedToday: 0,
          routinesCompletedToday: 0,
        },
        focusMinutesToday: 45,
        dailyTargetMinutes: 60,
        currentStreak: 2,
        routinesTruncated: false,
        routines: [],
      },
      unfinishedTasks: { totalMatching: 15, returnedCount: 15, truncated: false, tasks },
    };

    const catalog = buildEvidenceCatalog(ctx, { timezone: "Asia/Kolkata", productDate: "2026-12-26" });
    const built = buildBoundedPrompt({
      templateKey: "ask_athena",
      userPrompt: "Summarize my focus this week.",
      context: ctx,
      contextAllowlist: AI_CONTEXT_ALLOWLIST,
      contextLimits: ASSEMBLED_CONTEXT_LIMITS,
      availableFactIds: catalog.availableIds,
    });

    assert.equal(built.request.messages.length, 4);
    assert.ok(built.request.messages[2].content.startsWith('<untrusted_context format="json">'));
    assert.ok(built.request.messages[2].content.length > 4000);
    assert.ok(built.request.messages[3].content.startsWith('<available_fact_ids format="json">'));
    assert.doesNotThrow(() => parseAiRequest(built.request, "ollama"));
  });

  it("attaches safe failureReason and validationIssues without leaking raw model text", () => {
    let jsonErr = null;
    try {
      parseStructuredOutput("{SECRET_RAW_JSON", askAthenaModelOutputSchema, { provider: "ollama" });
    } catch (e) {
      jsonErr = e;
    }
    assert.equal(jsonErr?.code, AI_ERROR_CODES.AI_MALFORMED_OUTPUT);
    assert.equal(jsonErr?.diagnostics?.failureReason, "invalid_json");
    assert.equal(JSON.stringify(jsonErr?.diagnostics).includes("SECRET_RAW_JSON"), false);

    let schemaErr = null;
    try {
      parseStructuredOutput(
        {
          summary: "PRIVATE_SUMMARY_VALUE",
          factRefs: Array.from({ length: 11 }, (_, i) => `task:${i}`),
          suggestions: [],
          confidence: 95,
          warnings: [],
        },
        askAthenaModelOutputSchema,
        { provider: "ollama" }
      );
    } catch (e) {
      schemaErr = e;
    }
    assert.equal(schemaErr?.code, AI_ERROR_CODES.AI_MALFORMED_OUTPUT);
    assert.equal(schemaErr?.diagnostics?.failureReason, "schema_mismatch");
    assert.ok(schemaErr?.diagnostics?.validationIssues.includes("factRefs:too_big"));
    assert.ok(schemaErr?.diagnostics?.validationIssues.includes("confidence:invalid_value"));
    assert.equal(
      JSON.stringify(schemaErr?.diagnostics).includes("PRIVATE_SUMMARY_VALUE"),
      false
    );
  });
});
