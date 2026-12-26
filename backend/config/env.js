import crypto from "crypto";
import { z } from "zod";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { parseAiConfig } from "./aiConfig.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from backend/.env in local development if not already provided
dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const isPostgresUrl = (val) =>
  typeof val === "string" &&
  (val.startsWith("postgresql://") || val.startsWith("postgres://"));

const isRedisUrl = (val) =>
  typeof val === "string" &&
  (val.startsWith("redis://") || val.startsWith("rediss://"));

export function isValidBase64Url32ByteSecret(val) {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  // Exact 32-byte base64url string without '=' padding is 43 characters
  if (!/^[A-Za-z0-9_-]{43}$/.test(trimmed)) return false;
  const decoded = Buffer.from(trimmed, "base64url");
  return decoded.length === 32 && decoded.toString("base64url") === trimmed;
}

const isValidHttpUrl = (val) => {
  try {
    const parsed = new URL(val);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

export function parseAllowedOrigins(envObj = {}) {
  const origins = new Set();

  if (typeof envObj.ALLOWED_ORIGINS === "string" && envObj.ALLOWED_ORIGINS.trim()) {
    for (const raw of envObj.ALLOWED_ORIGINS.split(",")) {
      const trimmed = raw.trim().replace(/\/+$/, "");
      if (trimmed) {
        origins.add(trimmed);
      }
    }
  }

  if (typeof envObj.CLIENT_URL === "string" && envObj.CLIENT_URL.trim()) {
    origins.add(envObj.CLIENT_URL.trim().replace(/\/+$/, ""));
  }

  if (envObj.NODE_ENV !== "production") {
    origins.add("http://localhost:5173");
    origins.add("http://localhost:3000");
  }

  return Array.from(origins);
}

const baseEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"], {
      error: "NODE_ENV must be one of: development, production, test",
    })
    .default("development"),
  PORT: z
    .coerce
    .number({
      error: "PORT must be a valid number",
    })
    .int("PORT must be an integer")
    .positive("PORT must be a positive integer")
    .default(5000),
  DATABASE_URL: z.string().optional().default(""),
  DIRECT_URL: z.string().optional().default(""),
  OTP_HMAC_SECRET: z.string().optional().default(""),
  SESSION_HMAC_SECRET: z.string().optional().default(""),
  SESSION_RENEWAL_INTERVAL_SECONDS: z
    .coerce
    .number({
      error: "SESSION_RENEWAL_INTERVAL_SECONDS must be a valid number",
    })
    .int("SESSION_RENEWAL_INTERVAL_SECONDS must be an integer")
    .positive("SESSION_RENEWAL_INTERVAL_SECONDS must be a positive integer")
    .max(86400, "SESSION_RENEWAL_INTERVAL_SECONDS must not exceed 86400")
    .default(900),
  CLIENT_URL: z.string().optional().default(""),
  ALLOWED_ORIGINS: z.string().optional().default(""),
  APP_NAME: z.string().trim().min(1).default("Focus Workspace"),
  COMPANY_NAME: z.string().trim().min(1).default("Focus Productivity Labs"),
  BREVO_API_KEY: z
    .string({
      error: "BREVO_API_KEY must be a string",
    })
    .optional()
    .default(""),
  BREVO_SENDER_EMAIL: z
    .union(
      [
        z.email("BREVO_SENDER_EMAIL must be a valid email address"),
        z.literal(""),
      ],
      {
        error: "BREVO_SENDER_EMAIL must be a valid email address",
      }
    )
    .optional()
    .default(""),
  API_NINJAS: z.string().optional().default(""),
  REDIS_URL: z.string().optional().default(""),
  REDIS_KEY_PREFIX: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9:_-]+$/, "REDIS_KEY_PREFIX may only contain letters, numbers, ':', '_', '-'")
    .default("core"),
  UPSTASH_REDIS_REST_URL: z.string().optional().default(""),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().default(""),
});

export function parseEnv(rawEnv = process.env) {
  const parsed = baseEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const formattedErrors = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Backend environment configuration error:\n${formattedErrors}`);
  }

  const data = { ...parsed.data };
  const issues = [];

  // DATABASE_URL: required in production (no localhost fallback); default locally in dev/test
  if (!data.DATABASE_URL.trim()) {
    if (data.NODE_ENV === "production") {
      issues.push("DATABASE_URL is required in production and must not fall back to localhost.");
    } else {
      data.DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/app_dev";
    }
  } else if (!isPostgresUrl(data.DATABASE_URL.trim())) {
    issues.push("DATABASE_URL must start with postgresql:// or postgres://");
  } else {
    data.DATABASE_URL = data.DATABASE_URL.trim();
  }

  // DIRECT_URL: optional; used only by migration tooling when provided
  if (data.DIRECT_URL && data.DIRECT_URL.trim()) {
    if (!isPostgresUrl(data.DIRECT_URL.trim())) {
      issues.push("DIRECT_URL must start with postgresql:// or postgres://");
    } else {
      data.DIRECT_URL = data.DIRECT_URL.trim();
    }
  } else {
    data.DIRECT_URL = "";
  }

  // OTP_HMAC_SECRET: must be a 32-byte base64url secret (43 chars), required in production.
  // Required in production; if omitted in dev/test, generate an ephemeral development-only secret.
  if (!data.OTP_HMAC_SECRET.trim()) {
    if (data.NODE_ENV === "production") {
      issues.push(
        "OTP_HMAC_SECRET is required in production and must be a 32-byte base64url-encoded secret (43 characters)."
      );
    } else {
      data.OTP_HMAC_SECRET = crypto.randomBytes(32).toString("base64url");
    }
  } else if (!isValidBase64Url32ByteSecret(data.OTP_HMAC_SECRET)) {
    issues.push(
      "OTP_HMAC_SECRET must be a 32-byte secret encoded as base64url (43 characters, [A-Za-z0-9_-])."
    );
  } else {
    data.OTP_HMAC_SECRET = data.OTP_HMAC_SECRET.trim();
  }

  // SESSION_HMAC_SECRET: must be an independent 32-byte base64url secret (43 chars).
  // Required in production; if omitted in dev/test, generate an ephemeral development-only secret.
  if (!data.SESSION_HMAC_SECRET.trim()) {
    if (data.NODE_ENV === "production") {
      issues.push(
        "SESSION_HMAC_SECRET is required in production and must be a 32-byte base64url-encoded secret (43 characters)."
      );
    } else {
      data.SESSION_HMAC_SECRET = crypto.randomBytes(32).toString("base64url");
    }
  } else if (!isValidBase64Url32ByteSecret(data.SESSION_HMAC_SECRET)) {
    issues.push(
      "SESSION_HMAC_SECRET must be a 32-byte secret encoded as base64url (43 characters, [A-Za-z0-9_-])."
    );
  } else {
    data.SESSION_HMAC_SECRET = data.SESSION_HMAC_SECRET.trim();
  }

  if (
    isValidBase64Url32ByteSecret(data.OTP_HMAC_SECRET) &&
    isValidBase64Url32ByteSecret(data.SESSION_HMAC_SECRET) &&
    data.OTP_HMAC_SECRET === data.SESSION_HMAC_SECRET
  ) {
    issues.push("SESSION_HMAC_SECRET must be distinct from OTP_HMAC_SECRET.");
  }

  // Redis configuration validation:
  // - Production strictly requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
  // - Local dev/test uses REDIS_URL (defaulting to local Docker Redis) unless Upstash pair is provided
  data.UPSTASH_REDIS_REST_URL = data.UPSTASH_REDIS_REST_URL.trim();
  data.UPSTASH_REDIS_REST_TOKEN = data.UPSTASH_REDIS_REST_TOKEN.trim();
  data.REDIS_URL = data.REDIS_URL.trim();

  if (data.NODE_ENV === "production") {
    if (!data.UPSTASH_REDIS_REST_URL) {
      issues.push("UPSTASH_REDIS_REST_URL is required in production.");
    } else if (!isValidHttpUrl(data.UPSTASH_REDIS_REST_URL)) {
      issues.push("UPSTASH_REDIS_REST_URL must be a valid http:// or https:// URL.");
    }
    if (!data.UPSTASH_REDIS_REST_TOKEN) {
      issues.push("UPSTASH_REDIS_REST_TOKEN is required in production.");
    }
  } else {
    if (Boolean(data.UPSTASH_REDIS_REST_URL) !== Boolean(data.UPSTASH_REDIS_REST_TOKEN)) {
      issues.push(
        "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must both be provided together."
      );
    } else if (data.UPSTASH_REDIS_REST_URL && !isValidHttpUrl(data.UPSTASH_REDIS_REST_URL)) {
      issues.push("UPSTASH_REDIS_REST_URL must be a valid http:// or https:// URL.");
    }

    if (!data.REDIS_URL) {
      data.REDIS_URL = "redis://127.0.0.1:6379";
    } else if (!isRedisUrl(data.REDIS_URL)) {
      issues.push("REDIS_URL must start with redis:// or rediss://");
    }
  }

  // CLIENT_URL: default in non-production; optional in production if ALLOWED_ORIGINS is provided
  if (!data.CLIENT_URL.trim()) {
    if (data.NODE_ENV !== "production") {
      data.CLIENT_URL = "http://localhost:5173";
    }
  } else if (!isValidHttpUrl(data.CLIENT_URL.trim())) {
    issues.push("CLIENT_URL must be a valid http:// or https:// URL");
  } else {
    data.CLIENT_URL = data.CLIENT_URL.trim().replace(/\/+$/, "");
  }

  // ALLOWED_ORIGINS: validate each comma-separated origin URL
  if (data.ALLOWED_ORIGINS.trim()) {
    const entries = data.ALLOWED_ORIGINS.split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const origin of entries) {
      if (origin === "*") {
        issues.push("ALLOWED_ORIGINS must not contain wildcard '*' when credentials are enabled");
      } else if (!isValidHttpUrl(origin)) {
        issues.push(`ALLOWED_ORIGINS contains invalid URL: ${origin}`);
      }
    }
  }

  if (data.NODE_ENV === "production") {
    const configuredOrigins = parseAllowedOrigins(data);
    if (configuredOrigins.length === 0) {
      issues.push(
        "Production requires ALLOWED_ORIGINS or CLIENT_URL to specify allowed frontend origin(s)."
      );
    }
  }

  if (issues.length > 0) {
    const formatted = issues.map((msg) => `  - ${msg}`).join("\n");
    throw new Error(`Backend environment configuration error:\n${formatted}`);
  }

  // Optional backend-only AI provider configuration (disabled by default; never blocks startup on reachability)
  let aiConfig;
  try {
    aiConfig = parseAiConfig(rawEnv);
  } catch (aiErr) {
    throw new Error(`Backend environment configuration error:\n${aiErr.message.replace(/^AI configuration error:\n/, "")}`);
  }

  data.AI = aiConfig;

  return Object.freeze(data);
}

export const isTestEnvironment = () => {
  return (
    process.env.NODE_ENV === "test" ||
    process.env.npm_lifecycle_event === "test" ||
    process.execArgv.includes("--test") ||
    process.argv.some(
      (arg) => typeof arg === "string" && (arg.includes(".test.js") || arg.includes("--test"))
    )
  );
};

export const env = parseEnv(process.env);
export default env;
