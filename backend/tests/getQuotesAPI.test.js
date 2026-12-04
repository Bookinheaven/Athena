import { describe, it } from "node:test";
import assert from "node:assert/strict";
import getQuotesAPI, { FALLBACK_QUOTE } from "../utils/getQuotesAPI.js";

describe("getQuotesAPI External Fetch Policy", () => {
  it("returns normalized quote from primary provider when healthy", async () => {
    let calls = 0;
    const fetchMock = async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          quote: "  Discipline equals freedom.  ",
          author: "  Jocko Willink ",
        }),
      };
    };

    const result = await getQuotesAPI({ fetchImpl: fetchMock, timeoutMs: 200 });

    assert.equal(calls, 1);
    assert.deepEqual(result, {
      text: "Discipline equals freedom.",
      author: "Jocko Willink",
    });
  });

  it("aborts stalled upstream on timeout and resolves fallback quote quickly without retry loops", async () => {
    const observedUrls = [];
    const abortedSignals = [];

    const hangingFetch = async (url, init) => {
      observedUrls.push(url);
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => {
            abortedSignals.push(init.signal.aborted);
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      });
    };

    const startedAt = Date.now();
    const result = await getQuotesAPI({
      fetchImpl: hangingFetch,
      timeoutMs: 25,
      apiNinjasKey: "secret-test-key",
    });
    const elapsedMs = Date.now() - startedAt;

    assert.deepEqual(result, FALLBACK_QUOTE);
    // Single attempt per provider (2 providers max, zero retry loops)
    assert.equal(observedUrls.length, 2);
    assert.deepEqual(abortedSignals, [true, true]);
    assert.ok(elapsedMs < 500, `Expected bounded timeout fallback (<500ms), got ${elapsedMs}ms`);
  });

  it("falls back cleanly from failed primary to secondary provider and never leaks secrets", async () => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));

    try {
      let attempt = 0;
      const fetchMock = async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error("ECONNRESET secret-upstream-detail");
        }
        return {
          ok: true,
          status: 200,
          json: async () => [{ quote: "Stay focused.", author: "" }],
        };
      };

      const result = await getQuotesAPI({
        fetchImpl: fetchMock,
        timeoutMs: 100,
        apiNinjasKey: "super-secret-ninjas-key",
      });

      assert.equal(attempt, 2);
      assert.deepEqual(result, {
        text: "Stay focused.",
        author: "Unknown",
      });
      assert.equal(warnings.length, 1);
      assert.ok(!warnings[0].includes("super-secret-ninjas-key"));
      assert.ok(!warnings[0].includes("secret-upstream-detail"));
    } finally {
      console.warn = originalWarn;
    }
  });

  it("returns fallback quote on non-ok status codes or invalid JSON without throwing", async () => {
    let calls = 0;
    const fetchMock = async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, status: 502, json: async () => ({ error: "bad gateway" }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      };
    };

    const result = await getQuotesAPI({ fetchImpl: fetchMock, timeoutMs: 100 });

    assert.equal(calls, 2);
    assert.deepEqual(result, FALLBACK_QUOTE);
  });
});
