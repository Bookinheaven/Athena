import env from "../../config/env.js";
import {
  MAX_LINKED_ACCOUNTS,
  MAX_SESSION_ABSOLUTE_SECONDS,
  USER_SESSION_SET_TTL_SECONDS,
} from "../../config/sessionPolicy.js";
import { buildRedisKey, getRedisClient } from "./redisClient.js";

/**
 * Key-Slot & Redis Topology Assumption:
 * Multi-key Lua scripts in this module touch `<prefix>:sess:<digest>`,
 * `<prefix>:sess_id:<sessionId>`, and `<prefix>:user_sess:<userId>`.
 * Both single-node local Docker Redis and Upstash Serverless REST Redis execute
 * these multi-key Lua scripts natively within one logical database.
 * If deployed on a sharded OSS Redis Cluster in the future, either place keys
 * under shared hash tags or split reverse/user-set bookkeeping accordingly.
 */

export const CREATE_SESSION_LUA = `
local sessKey = KEYS[1]
local sessIdKey = KEYS[2]
local userSessKey = KEYS[3]

local sessJson = ARGV[1]
local digest = ARGV[2]
local ttl = tonumber(ARGV[3])
local userSetTtl = tonumber(ARGV[4])

if not ttl or ttl <= 0 then
  return 'INVALID_TTL'
end
if not userSetTtl or userSetTtl <= 0 then
  userSetTtl = ttl + 60
end

if redis.call('EXISTS', sessIdKey) == 1 then
  return 'DUPLICATE_SESSION_ID'
end
if redis.call('EXISTS', sessKey) == 1 then
  return 'CREDENTIAL_COLLISION'
end

redis.call('SET', sessKey, sessJson, 'EX', ttl)
redis.call('SET', sessIdKey, digest, 'EX', ttl)
redis.call('SADD', userSessKey, digest)

local currentSetTtl = redis.call('TTL', userSessKey)
if not currentSetTtl or currentSetTtl < userSetTtl then
  redis.call('EXPIRE', userSessKey, userSetTtl)
end

return 'OK'
`;

export const TOUCH_SESSION_LUA = `
local sessKey = KEYS[1]
local sessIdKey = KEYS[2]
local userSessKey = KEYS[3]

local expectedDigest = ARGV[1]
local nowSec = tonumber(ARGV[2])
local absSec = tonumber(ARGV[3])
local idleTtlSec = tonumber(ARGV[4])
local updatedJson = ARGV[5]

local currentJson = redis.call('GET', sessKey)
if not currentJson then
  return 'MISSING'
end

local reverseDigest = redis.call('GET', sessIdKey)
if not reverseDigest or reverseDigest ~= expectedDigest then
  return 'CONFLICT'
end

local remaining = absSec - nowSec
if not remaining or remaining <= 0 then
  redis.call('DEL', sessKey, sessIdKey)
  if userSessKey and userSessKey ~= '' then
    redis.call('SREM', userSessKey, expectedDigest)
  end
  return 'EXPIRED'
end

local newTtl = math.min(idleTtlSec, remaining)
if newTtl <= 0 then
  redis.call('DEL', sessKey, sessIdKey)
  if userSessKey and userSessKey ~= '' then
    redis.call('SREM', userSessKey, expectedDigest)
  end
  return 'EXPIRED'
end

redis.call('SET', sessKey, updatedJson, 'EX', newTtl)
redis.call('SET', sessIdKey, expectedDigest, 'EX', newTtl)
return tostring(newTtl)
`;

export const ROTATE_SESSION_CREDENTIAL_LUA = `
local oldSessKey = KEYS[1]
local sessIdKey = KEYS[2]
local userSessKey = KEYS[3]
local newSessKey = KEYS[4]

local expectedOldDigest = ARGV[1]
local newDigest = ARGV[2]
local newSessJson = ARGV[3]
local nowSec = tonumber(ARGV[4])
local absSec = tonumber(ARGV[5])
local idleTtlSec = tonumber(ARGV[6])
local userSetTtl = tonumber(ARGV[7])

local reverseDigest = redis.call('GET', sessIdKey)
local oldExists = redis.call('GET', oldSessKey)

if not reverseDigest and not oldExists then
  return 'MISSING'
end
if reverseDigest and reverseDigest ~= expectedOldDigest then
  return 'CONFLICT'
end
if not oldExists then
  return 'MISSING'
end

local remaining = absSec - nowSec
if not remaining or remaining <= 0 then
  redis.call('DEL', oldSessKey, sessIdKey)
  redis.call('SREM', userSessKey, expectedOldDigest)
  return 'EXPIRED'
end

local ttl = math.min(idleTtlSec, remaining)
if ttl <= 0 then
  redis.call('DEL', oldSessKey, sessIdKey)
  redis.call('SREM', userSessKey, expectedOldDigest)
  return 'EXPIRED'
end

if redis.call('EXISTS', newSessKey) == 1 then
  return 'COLLISION'
end

redis.call('DEL', oldSessKey)
redis.call('SET', newSessKey, newSessJson, 'EX', ttl)
redis.call('SET', sessIdKey, newDigest, 'EX', ttl)
redis.call('SREM', userSessKey, expectedOldDigest)
redis.call('SADD', userSessKey, newDigest)

if userSetTtl and userSetTtl > 0 then
  local currentSetTtl = redis.call('TTL', userSessKey)
  if not currentSetTtl or currentSetTtl < userSetTtl then
    redis.call('EXPIRE', userSessKey, userSetTtl)
  end
end

return 'OK'
`;

export const REVOKE_BY_SESSION_ID_LUA = `
local sessIdKey = KEYS[1]
local userSessKey = KEYS[2]
local sessKeyPrefix = ARGV[1]

local digest = redis.call('GET', sessIdKey)
if not digest then
  return 'MISSING'
end

local sessKey = sessKeyPrefix .. digest
redis.call('DEL', sessKey, sessIdKey)
if userSessKey and userSessKey ~= '' then
  redis.call('SREM', userSessKey, digest)
end

return 'OK'
`;

export const UPSERT_GROUP_MEMBER_LUA = `
local mgrpKey = KEYS[1]
local userId = ARGV[1]
local memberJson = ARGV[2]
local metaJson = ARGV[3]
local maxAccounts = tonumber(ARGV[4])
local ttl = tonumber(ARGV[5])

if not ttl or ttl <= 0 then
  return 'INVALID_TTL'
end
if not maxAccounts or maxAccounts <= 0 then
  maxAccounts = 5
end

local hasMeta = redis.call('HEXISTS', mgrpKey, '_meta')
if hasMeta == 0 then
  redis.call('HSET', mgrpKey, '_meta', metaJson)
end

local alreadyMember = redis.call('HEXISTS', mgrpKey, userId)
if alreadyMember == 0 then
  local totalFields = redis.call('HLEN', mgrpKey)
  local memberCount = totalFields - 1
  if memberCount >= maxAccounts then
    return 'GROUP_LIMIT_EXCEEDED'
  end
end

redis.call('HSET', mgrpKey, userId, memberJson)
local currentTtl = redis.call('TTL', mgrpKey)
if not currentTtl or currentTtl < ttl then
  redis.call('EXPIRE', mgrpKey, ttl)
end

return 'OK'
`;

export const REMOVE_GROUP_MEMBER_LUA = `
local mgrpKey = KEYS[1]
local userId = ARGV[1]

if redis.call('EXISTS', mgrpKey) == 0 then
  return 'MISSING'
end

redis.call('HDEL', mgrpKey, userId)
local remaining = redis.call('HLEN', mgrpKey)
local hasMeta = redis.call('HEXISTS', mgrpKey, '_meta')
if remaining == 0 or (remaining == 1 and hasMeta == 1) then
  redis.call('DEL', mgrpKey)
  return 'EMPTY'
end

return 'OK'
`;

export function buildSessionKeys({
  digest,
  sessionId,
  userId,
  groupDigest,
  keyPrefix = env.REDIS_KEY_PREFIX,
}) {
  return {
    sessKeyPrefix: `${buildRedisKey(["sess"], keyPrefix)}:`,
    sessKey: digest ? buildRedisKey(["sess", digest], keyPrefix) : null,
    sessIdKey: sessionId ? buildRedisKey(["sess_id", sessionId], keyPrefix) : null,
    userSessKey: userId ? buildRedisKey(["user_sess", userId], keyPrefix) : null,
    mgrpKey: groupDigest ? buildRedisKey(["mgrp", groupDigest], keyPrefix) : null,
  };
}

export class SessionStore {
  constructor(deps = {}) {
    this.getClient = deps.getClient || getRedisClient;
    this.keyPrefix = deps.keyPrefix || env.REDIS_KEY_PREFIX;
    this.userSessionSetTtlSeconds =
      deps.userSessionSetTtlSeconds || USER_SESSION_SET_TTL_SECONDS;
  }

  _keys(parts) {
    return buildSessionKeys({ ...parts, keyPrefix: this.keyPrefix });
  }

  async createSession({ digest, sessionId, userId, payload, ttlSeconds }) {
    const client = this.getClient();
    const { sessKey, sessIdKey, userSessKey } = this._keys({ digest, sessionId, userId });

    const outcome = await client.evalScript(
      CREATE_SESSION_LUA,
      [sessKey, sessIdKey, userSessKey],
      [
        JSON.stringify(payload),
        String(digest),
        String(Math.floor(ttlSeconds)),
        String(Math.floor(this.userSessionSetTtlSeconds)),
      ]
    );

    return String(outcome);
  }

  async findRawByDigest(digest) {
    const client = this.getClient();
    const { sessKey } = this._keys({ digest });
    return client.get(sessKey);
  }

  async findDigestBySessionId(sessionId) {
    const client = this.getClient();
    const { sessIdKey } = this._keys({ sessionId });
    return client.get(sessIdKey);
  }

  async existsBySessionId(sessionId) {
    const client = this.getClient();
    const { sessIdKey } = this._keys({ sessionId });
    const count = await client.exists(sessIdKey);
    return count === 1;
  }

  async getSessionTtl(digest) {
    const client = this.getClient();
    const { sessKey } = this._keys({ digest });
    return client.ttl(sessKey);
  }

  async touchSession({ digest, sessionId, userId, nowSec, absSec, idleTtlSeconds, updatedPayload }) {
    const client = this.getClient();
    const { sessKey, sessIdKey, userSessKey } = this._keys({ digest, sessionId, userId });

    const outcome = await client.evalScript(
      TOUCH_SESSION_LUA,
      [sessKey, sessIdKey, userSessKey || ""],
      [
        String(digest),
        String(Math.floor(nowSec)),
        String(Math.floor(absSec)),
        String(Math.floor(idleTtlSeconds)),
        JSON.stringify(updatedPayload),
      ]
    );

    const str = String(outcome);
    if (/^\d+$/.test(str)) {
      return { status: "OK", ttlSeconds: Number(str) };
    }
    return { status: str, ttlSeconds: 0 };
  }

  async rotateCredential({
    oldDigest,
    newDigest,
    sessionId,
    userId,
    newPayload,
    nowSec,
    absSec,
    idleTtlSeconds,
  }) {
    const client = this.getClient();
    const oldKeys = this._keys({ digest: oldDigest, sessionId, userId });
    const newKeys = this._keys({ digest: newDigest });

    const outcome = await client.evalScript(
      ROTATE_SESSION_CREDENTIAL_LUA,
      [oldKeys.sessKey, oldKeys.sessIdKey, oldKeys.userSessKey, newKeys.sessKey],
      [
        String(oldDigest),
        String(newDigest),
        JSON.stringify(newPayload),
        String(Math.floor(nowSec)),
        String(Math.floor(absSec)),
        String(Math.floor(idleTtlSeconds)),
        String(Math.floor(this.userSessionSetTtlSeconds)),
      ]
    );

    return String(outcome);
  }

  async revokeBySessionId(sessionId, userId = "") {
    const client = this.getClient();
    const { sessIdKey, userSessKey, sessKeyPrefix } = this._keys({ sessionId, userId });

    const outcome = await client.evalScript(
      REVOKE_BY_SESSION_ID_LUA,
      [sessIdKey, userSessKey || ""],
      [sessKeyPrefix]
    );

    return String(outcome);
  }

  async deleteDirectKeyByDigest(digest, userId = "") {
    const client = this.getClient();
    const { sessKey, userSessKey } = this._keys({ digest, userId });
    await client.del(sessKey);
    if (userSessKey) {
      await client.srem(userSessKey, digest);
    }
  }

  async enumerateActiveSessionReferences(userId) {
    const client = this.getClient();
    const { userSessKey } = this._keys({ userId });
    const members = await client.smembers(userSessKey);
    if (!members || members.length === 0) {
      return { activeDigests: [], staleDigests: [] };
    }

    const activeDigests = [];
    const staleDigests = [];

    const batchSize = 50;
    for (let i = 0; i < members.length; i += batchSize) {
      const batch = members.slice(i, i + batchSize);
      const checks = await Promise.all(
        batch.map(async (digest) => {
          const { sessKey } = this._keys({ digest });
          const existsCount = await client.exists(sessKey);
          return { digest, exists: existsCount > 0 };
        })
      );
      for (const item of checks) {
        if (item.exists) {
          activeDigests.push(item.digest);
        } else {
          staleDigests.push(item.digest);
        }
      }
    }

    return { activeDigests, staleDigests };
  }

  async removeStaleReferences(userId, staleDigests = []) {
    if (!Array.isArray(staleDigests) || staleDigests.length === 0) return 0;
    const client = this.getClient();
    const { userSessKey } = this._keys({ userId });
    return client.srem(userSessKey, ...staleDigests);
  }

  async revokeAllForUser(userId) {
    const client = this.getClient();
    const { userSessKey } = this._keys({ userId });
    const digests = await client.smembers(userSessKey);

    if (!digests || digests.length === 0) {
      await client.del(userSessKey);
      return { revokedCount: 0 };
    }

    let revokedCount = 0;
    const batchSize = 50;

    for (let i = 0; i < digests.length; i += batchSize) {
      const batch = digests.slice(i, i + batchSize);
      const keysToDelete = [];

      await Promise.all(
        batch.map(async (digest) => {
          const { sessKey } = this._keys({ digest });
          keysToDelete.push(sessKey);
          const raw = await client.get(sessKey);
          if (raw) {
            revokedCount++;
            try {
              const parsed = JSON.parse(raw);
              if (parsed?.sid) {
                const { sessIdKey } = this._keys({ sessionId: String(parsed.sid) });
                keysToDelete.push(sessIdKey);
              }
            } catch {
              // Corrupted JSON; sessKey will still be deleted below
            }
          }
        })
      );

      if (keysToDelete.length > 0) {
        await client.del(...keysToDelete);
      }
    }

    await client.del(userSessKey);
    return { revokedCount };
  }

  async findSessionBySessionId(sessionId) {
    const client = this.getClient();
    const digest = await this.findDigestBySessionId(sessionId);
    if (!digest) {
      return null;
    }
    const { sessKey } = this._keys({ digest });
    const rawJson = await client.get(sessKey);
    if (!rawJson) {
      return null;
    }
    return { digest, rawJson };
  }

  async readAccountGroup(groupDigest) {
    const client = this.getClient();
    const { mgrpKey } = this._keys({ groupDigest });
    const hash = await client.hgetall(mgrpKey);
    if (!hash || Object.keys(hash).length === 0) {
      return null;
    }

    let meta = null;
    if (hash._meta) {
      try {
        meta = JSON.parse(hash._meta);
      } catch {
        return null;
      }
    }

    const members = {};
    for (const [field, value] of Object.entries(hash)) {
      if (field === "_meta") continue;
      try {
        members[field] = JSON.parse(value);
      } catch {
        // Ignore malformed individual entry; caller can prune
      }
    }

    return { meta, members };
  }

  async upsertGroupMember({
    groupDigest,
    userId,
    memberPayload,
    gid,
    maxAccounts = MAX_LINKED_ACCOUNTS,
    ttlSeconds = MAX_SESSION_ABSOLUTE_SECONDS,
  }) {
    const client = this.getClient();
    const { mgrpKey } = this._keys({ groupDigest });

    const outcome = await client.evalScript(
      UPSERT_GROUP_MEMBER_LUA,
      [mgrpKey],
      [
        String(userId),
        JSON.stringify(memberPayload),
        JSON.stringify({ gid: String(gid) }),
        String(Math.floor(maxAccounts)),
        String(Math.floor(ttlSeconds)),
      ]
    );

    return String(outcome);
  }

  async removeGroupMember(groupDigest, userId) {
    const client = this.getClient();
    const { mgrpKey } = this._keys({ groupDigest });
    const outcome = await client.evalScript(
      REMOVE_GROUP_MEMBER_LUA,
      [mgrpKey],
      [String(userId)]
    );
    return String(outcome);
  }

  async deleteAccountGroup(groupDigest) {
    const client = this.getClient();
    const { mgrpKey } = this._keys({ groupDigest });
    await client.del(mgrpKey);
  }
}

export const sessionStore = new SessionStore();
export default sessionStore;
