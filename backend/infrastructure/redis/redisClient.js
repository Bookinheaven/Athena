import { Redis as UpstashRedis } from "@upstash/redis";
import { createClient as createNodeRedisClient } from "redis";
import env from "../../config/env.js";

export class RedisUnavailableError extends Error {
  constructor(message = "Redis service is temporarily unavailable.") {
    super(message);
    this.name = "RedisUnavailableError";
    this.statusCode = 503;
    this.code = "REDIS_UNAVAILABLE";
  }
}

export function sanitizeRedisErrorMessage(err) {
  const raw = err?.message ? String(err.message) : "Unknown Redis error";
  return raw
    .replace(/rediss?:\/\/[^@\s]+@/gi, "redis://***@")
    .replace(/https?:\/\/[^@\s]+@/gi, "https://***@")
    .replace(/\b(sid|grp)_[A-Za-z0-9_-]+\b/g, "$1_[REDACTED]");
}

function normalizeStringArgs(values) {
  return values
    .flat()
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v))
    .filter(Boolean);
}

function normalizeHashEntries(fieldOrMap, maybeValue) {
  if (fieldOrMap && typeof fieldOrMap === "object" && !Array.isArray(fieldOrMap)) {
    const entries = {};
    for (const [k, v] of Object.entries(fieldOrMap)) {
      if (v !== undefined && v !== null) {
        entries[String(k)] = String(v);
      }
    }
    return entries;
  }
  if (
    typeof fieldOrMap === "string" &&
    fieldOrMap.length > 0 &&
    maybeValue !== undefined &&
    maybeValue !== null
  ) {
    return { [fieldOrMap]: String(maybeValue) };
  }
  throw new Error("hset requires a non-empty field/value pair or hash object.");
}

function normalizeHashResult(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      if (raw[i] !== undefined && raw[i] !== null && raw[i + 1] !== undefined && raw[i + 1] !== null) {
        out[String(raw[i])] = String(raw[i + 1]);
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined && v !== null) {
      out[String(k)] = String(v);
    }
  }
  return out;
}

export function buildRedisKey(parts = [], prefix = env.REDIS_KEY_PREFIX) {
  const cleanPrefix = String(prefix || env.REDIS_KEY_PREFIX || "core")
    .trim()
    .replace(/:+$/, "");
  const segments = Array.isArray(parts) ? parts : [parts];
  const cleanSegments = segments
    .map((s) => String(s ?? "").trim())
    .filter(Boolean);
  return [cleanPrefix, ...cleanSegments].join(":");
}

export function getRedisProviderMode(envObj = env) {
  if (envObj.NODE_ENV === "production") {
    return "upstash";
  }
  if (envObj.UPSTASH_REDIS_REST_URL && envObj.UPSTASH_REDIS_REST_TOKEN) {
    return "upstash";
  }
  return "node-redis";
}

class UpstashRedisAdapter {
  constructor(envObj) {
    if (!envObj.UPSTASH_REDIS_REST_URL || !envObj.UPSTASH_REDIS_REST_TOKEN) {
      throw new RedisUnavailableError(
        "Upstash Redis REST configuration is missing."
      );
    }

    const retryConfig = {
      retries: 1,
      backoff: (retryCount) => retryCount * 100,
    };

    // Raw-string mode guarantees parity with node-redis string/Lua return values
    this.client = new UpstashRedis({
      url: envObj.UPSTASH_REDIS_REST_URL,
      token: envObj.UPSTASH_REDIS_REST_TOKEN,
      automaticDeserialization: false,
      retry: retryConfig,
    });

    // Separate default client dedicated to @upstash/ratelimit SDK expectations
    this.ratelimitClient = new UpstashRedis({
      url: envObj.UPSTASH_REDIS_REST_URL,
      token: envObj.UPSTASH_REDIS_REST_TOKEN,
      retry: retryConfig,
    });

    this.provider = "upstash";
  }

  _wrapError(err) {
    if (err instanceof RedisUnavailableError) return err;
    console.error("[Redis:upstash] Operation failed:", sanitizeRedisErrorMessage(err));
    return new RedisUnavailableError();
  }

  async ping() {
    try {
      return await this.client.ping();
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async get(key) {
    try {
      const val = await this.client.get(key);
      return val === null || val === undefined ? null : String(val);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async set(key, value, options = {}) {
    try {
      const opts = {};
      if (typeof options.ex === "number") opts.ex = options.ex;
      if (options.nx) opts.nx = true;
      return await this.client.set(key, String(value), opts);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async del(...keys) {
    const clean = keys.flat().filter(Boolean);
    if (clean.length === 0) return 0;
    try {
      return await this.client.del(...clean);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async incr(key) {
    try {
      return await this.client.incr(key);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async expire(key, seconds) {
    try {
      const res = await this.client.expire(key, seconds);
      return res ? 1 : 0;
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async exists(...keys) {
    const clean = normalizeStringArgs(keys);
    if (clean.length === 0) return 0;
    try {
      return Number(await this.client.exists(...clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async sadd(key, ...members) {
    const clean = normalizeStringArgs(members);
    if (clean.length === 0) return 0;
    try {
      return Number(await this.client.sadd(key, ...clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async srem(key, ...members) {
    const clean = normalizeStringArgs(members);
    if (clean.length === 0) return 0;
    try {
      return Number(await this.client.srem(key, ...clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async smembers(key) {
    try {
      const res = await this.client.smembers(key);
      return Array.isArray(res) ? res.map(String) : [];
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hset(key, fieldOrMap, maybeValue) {
    const entries = normalizeHashEntries(fieldOrMap, maybeValue);
    if (Object.keys(entries).length === 0) return 0;
    try {
      return Number(await this.client.hset(key, entries));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hget(key, field) {
    try {
      const val = await this.client.hget(key, String(field));
      return val === null || val === undefined ? null : String(val);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hdel(key, ...fields) {
    const clean = normalizeStringArgs(fields);
    if (clean.length === 0) return 0;
    try {
      return Number(await this.client.hdel(key, ...clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hgetall(key) {
    try {
      const res = await this.client.hgetall(key);
      return normalizeHashResult(res);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async ttl(key) {
    try {
      return await this.client.ttl(key);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async evalScript(script, keys = [], args = []) {
    try {
      return await this.client.eval(
        script,
        keys.map(String),
        args.map(String)
      );
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async close() {
    // Stateless REST transport requires no socket teardown
  }
}

class NodeRedisAdapter {
  constructor(envObj) {
    const url = envObj.REDIS_URL || "redis://127.0.0.1:6379";
    this.provider = "node-redis";
    this.connectPromise = null;
    this.closed = false;

    this.client = createNodeRedisClient({
      url,
      socket: {
        connectTimeout: 3000,
        reconnectStrategy: (retries) => {
          if (this.closed || retries > 2) return false;
          return Math.min(retries * 100, 500);
        },
      },
    });

    this.client.on("error", (err) => {
      console.error("[Redis:node-redis] Client error:", sanitizeRedisErrorMessage(err));
    });
  }

  async _ensureConnected() {
    if (this.closed) {
      throw new RedisUnavailableError("Redis client has been closed.");
    }
    if (this.client.isReady) {
      return this.client;
    }
    if (!this.connectPromise) {
      this.connectPromise = this.client
        .connect()
        .catch((err) => {
          this.connectPromise = null;
          throw new RedisUnavailableError(
            `Unable to connect to Redis: ${sanitizeRedisErrorMessage(err)}`
          );
        });
    }
    await this.connectPromise;
    return this.client;
  }

  _wrapError(err) {
    if (err instanceof RedisUnavailableError) return err;
    console.error("[Redis:node-redis] Operation failed:", sanitizeRedisErrorMessage(err));
    return new RedisUnavailableError();
  }

  async ping() {
    try {
      const c = await this._ensureConnected();
      return await c.ping();
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async get(key) {
    try {
      const c = await this._ensureConnected();
      return await c.get(key);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async set(key, value, options = {}) {
    try {
      const c = await this._ensureConnected();
      const opts = {};
      if (typeof options.ex === "number") opts.EX = options.ex;
      if (options.nx) opts.NX = true;
      return await c.set(key, String(value), opts);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async del(...keys) {
    const clean = keys.flat().filter(Boolean);
    if (clean.length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return await c.del(clean);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async incr(key) {
    try {
      const c = await this._ensureConnected();
      return await c.incr(key);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async expire(key, seconds) {
    try {
      const c = await this._ensureConnected();
      const res = await c.expire(key, seconds);
      return res ? 1 : 0;
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async exists(...keys) {
    const clean = normalizeStringArgs(keys);
    if (clean.length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return Number(await c.exists(clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async sadd(key, ...members) {
    const clean = normalizeStringArgs(members);
    if (clean.length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return Number(await c.sAdd(key, clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async srem(key, ...members) {
    const clean = normalizeStringArgs(members);
    if (clean.length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return Number(await c.sRem(key, clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async smembers(key) {
    try {
      const c = await this._ensureConnected();
      const res = await c.sMembers(key);
      return Array.isArray(res) ? res.map(String) : [];
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hset(key, fieldOrMap, maybeValue) {
    const entries = normalizeHashEntries(fieldOrMap, maybeValue);
    if (Object.keys(entries).length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return Number(await c.hSet(key, entries));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hget(key, field) {
    try {
      const c = await this._ensureConnected();
      const val = await c.hGet(key, String(field));
      return val === null || val === undefined ? null : String(val);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hdel(key, ...fields) {
    const clean = normalizeStringArgs(fields);
    if (clean.length === 0) return 0;
    try {
      const c = await this._ensureConnected();
      return Number(await c.hDel(key, clean));
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async hgetall(key) {
    try {
      const c = await this._ensureConnected();
      const res = await c.hGetAll(key);
      return normalizeHashResult(res);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async ttl(key) {
    try {
      const c = await this._ensureConnected();
      return await c.ttl(key);
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async evalScript(script, keys = [], args = []) {
    try {
      const c = await this._ensureConnected();
      return await c.eval(script, {
        keys: keys.map(String),
        arguments: args.map(String),
      });
    } catch (err) {
      throw this._wrapError(err);
    }
  }

  async close() {
    this.closed = true;
    this.connectPromise = null;
    if (this.client.isOpen) {
      await this.client.quit().catch(() => this.client.disconnect());
    }
  }
}

export function createRedisAdapter(envObj = env) {
  const mode = getRedisProviderMode(envObj);
  if (mode === "upstash") {
    return new UpstashRedisAdapter(envObj);
  }
  return new NodeRedisAdapter(envObj);
}

let sharedAdapter = null;

export function getRedisClient() {
  if (!sharedAdapter) {
    sharedAdapter = createRedisAdapter(env);
  }
  return sharedAdapter;
}

export async function closeRedisClient() {
  if (sharedAdapter) {
    await sharedAdapter.close();
    sharedAdapter = null;
  }
}
