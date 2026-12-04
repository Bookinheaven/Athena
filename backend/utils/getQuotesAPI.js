import env from "../config/env.js";

export const DEFAULT_QUOTE_TIMEOUT_MS = 3500;

export const FALLBACK_QUOTE = Object.freeze({
  text: "Focus on progress, not perfection.",
  author: "Unknown",
});

function buildQuoteProviders(apiNinjasKey) {
  return [
    {
      name: "motivational-spark",
      url: "https://motivational-spark-api.vercel.app/api/quotes/random",
      headers: {},
      transform: (data) => ({
        text: typeof data?.quote === "string" ? data.quote.trim() : "",
        author: typeof data?.author === "string" && data.author.trim() ? data.author.trim() : "Unknown",
      }),
    },
    {
      name: "api-ninjas",
      url: "https://api.api-ninjas.com/v2/randomquotes?categories=motivational",
      headers: apiNinjasKey ? { "X-Api-Key": apiNinjasKey } : {},
      transform: (data) => {
        const first = Array.isArray(data) ? data[0] : null;
        return {
          text: typeof first?.quote === "string" ? first.quote.trim() : "",
          author:
            typeof first?.author === "string" && first.author.trim() ? first.author.trim() : "Unknown",
        };
      },
    },
  ];
}

async function fetchWithTimeout(fetchImpl, url, headers, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Upstream request timed out"));
  }, timeoutMs);

  try {
    return await fetchImpl(url, {
      headers,
      signal: controller.signal,
    });
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error(`Timed out after ${timeoutMs}ms`);
      timeoutError.name = "TimeoutError";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a motivational quote from external upstream providers with a bounded
 * per-provider timeout and single attempt per provider, falling back safely on failure.
 */
async function getQuotesAPI(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const rawTimeout = options.timeoutMs;
  const timeoutMs =
    typeof rawTimeout === "number" && Number.isFinite(rawTimeout) && rawTimeout > 0
      ? rawTimeout
      : DEFAULT_QUOTE_TIMEOUT_MS;
  const apiNinjasKey = options.apiNinjasKey !== undefined ? options.apiNinjasKey : env.API_NINJAS;

  const providers = buildQuoteProviders(apiNinjasKey);

  for (const provider of providers) {
    try {
      const response = await fetchWithTimeout(fetchImpl, provider.url, provider.headers, timeoutMs);

      if (!response?.ok) {
        throw new Error(`HTTP ${response?.status ?? "unknown"}`);
      }

      const data = await response.json();
      const quote = provider.transform(data);

      if (quote?.text) {
        return quote;
      }

      throw new Error("Invalid quote payload");
    } catch (error) {
      const reason = error?.name === "TimeoutError" ? `timeout (${timeoutMs}ms)` : "upstream failure";
      console.warn(`[QuotesAPI] Provider "${provider.name}" failed: ${reason}`);
    }
  }

  return { ...FALLBACK_QUOTE };
}

export default getQuotesAPI;
