const AUTH_LOOP_PATHS = new Set([
  "/",
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
]);

const DUMMY_ORIGIN = "https://athena.local";

function toCandidateString(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "object" && typeof raw.pathname === "string") {
    const search = typeof raw.search === "string" ? raw.search : "";
    const hash = typeof raw.hash === "string" ? raw.hash : "";
    return `${raw.pathname}${search}${hash}`.trim();
  }
  return "";
}

/**
 * Validates and returns a safe same-origin relative application path.
 * Rejects external URLs, protocol-relative URLs, backslashes, unsafe schemes,
 * control characters, and auth routes (to prevent redirect loops).
 *
 * @param {string | { pathname?: string, search?: string, hash?: string } | null | undefined} rawDestination
 * @param {string} [fallback="/dashboard"]
 * @returns {string}
 */
export function resolveSafeRedirectPath(rawDestination, fallback = "/dashboard") {
  const candidate = toCandidateString(rawDestination);
  if (!candidate) return fallback;

  // Must start with a single '/' and never contain backslashes or ASCII control chars
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return fallback;
  if (candidate.includes("\\")) return fallback;
  for (let i = 0; i < candidate.length; i += 1) {
    const code = candidate.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return fallback;
  }

  let parsed;
  try {
    parsed = new URL(candidate, DUMMY_ORIGIN);
  } catch {
    return fallback;
  }

  if (parsed.origin !== DUMMY_ORIGIN) return fallback;
  if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
    return fallback;
  }
  if (AUTH_LOOP_PATHS.has(parsed.pathname)) return fallback;

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export default resolveSafeRedirectPath;
