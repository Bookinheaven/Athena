import { z } from "zod";
import {
  ALLOWED_WORKSPACE_KEYS,
  FORBIDDEN_KEYS,
  MAX_TOTAL_INSTANCES,
  MAX_WORKSPACE_BYTES,
  REFERENCE_CANVAS_WIDTH,
  WORKSPACE_COMPONENT_SPECS,
  WORKSPACE_COMPONENT_TYPES,
  WORKSPACE_FORMAT,
  WORKSPACE_SCHEMA_VERSION,
} from "../config/workspaceContract.js";

const INSTANCE_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const MAX_EXTRA_CONFIG_KEYS = 16;
const MAX_EXTRA_STRING_LEN = 120;
const MAX_EXTRA_ARRAY_LEN = 20;

export function hasForbiddenKeys(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return true; // Reject circular structures
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasForbiddenKeys(value[i], seen)) return true;
    }
    return false;
  }

  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], seen)) return true;
  }
  return false;
}

export function validateWorkspaceKey(rawKey) {
  if (typeof rawKey !== "string" || !ALLOWED_WORKSPACE_KEYS.has(rawKey.trim())) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_KEY",
      message: "Unsupported workspace key.",
    };
  }
  return { ok: true, workspaceKey: rawKey.trim() };
}

function validateExtraConfigValue(val) {
  if (typeof val === "boolean") return true;
  if (typeof val === "number") return Number.isFinite(val);
  if (typeof val === "string") return val.length <= MAX_EXTRA_STRING_LEN;
  if (Array.isArray(val)) {
    if (val.length > MAX_EXTRA_ARRAY_LEN) return false;
    return val.every(
      (item) =>
        (typeof item === "string" && item.length <= MAX_EXTRA_STRING_LEN) ||
        (typeof item === "number" && Number.isFinite(item)) ||
        typeof item === "boolean"
    );
  }
  return false;
}

function validateInstanceConfig(type, rawConfig, ctx, pathPrefix) {
  if (rawConfig === undefined) return {};
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...pathPrefix, "config"],
      message: "Instance config must be a JSON object.",
    });
    return {};
  }

  const spec = WORKSPACE_COMPONENT_SPECS[type];
  const configSpec = spec?.configSpec || {};
  const cleaned = {};
  let extraCount = 0;

  for (const [key, val] of Object.entries(rawConfig)) {
    if (FORBIDDEN_KEYS.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...pathPrefix, "config", key],
        message: "Forbidden config key.",
      });
      continue;
    }

    const fieldRule = configSpec[key];
    if (!fieldRule) {
      extraCount += 1;
      if (extraCount > MAX_EXTRA_CONFIG_KEYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: "Too many unknown configuration keys.",
        });
        continue;
      }
      if (!validateExtraConfigValue(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Invalid value for extra config key '${key}'.`,
        });
        continue;
      }
      cleaned[key] = Array.isArray(val) ? [...val] : val;
      continue;
    }

    if (fieldRule.type === "boolean") {
      if (typeof val !== "boolean") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Config '${key}' must be a boolean.`,
        });
      } else {
        cleaned[key] = val;
      }
    } else if (fieldRule.type === "enum") {
      if (typeof val !== "string" || !fieldRule.values.includes(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Config '${key}' must be one of: ${fieldRule.values.join(", ")}.`,
        });
      } else {
        cleaned[key] = val;
      }
    } else if (fieldRule.type === "string") {
      const maxLen = fieldRule.maxLength || 60;
      if (typeof val !== "string" || val.length > maxLen) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Config '${key}' must be a string up to ${maxLen} characters.`,
        });
      } else if (!fieldRule.allowEmpty && val.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Config '${key}' cannot be empty.`,
        });
      } else {
        cleaned[key] = val.trim();
      }
    } else if (fieldRule.type === "multiselect") {
      if (!Array.isArray(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "config", key],
          message: `Config '${key}' must be an array.`,
        });
      } else {
        const unique = Array.from(new Set(val));
        const allValid = unique.every(
          (item) => typeof item === "string" && fieldRule.values.includes(item)
        );
        const minSelected = fieldRule.minSelected ?? 1;
        if (!allValid || unique.length < minSelected) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...pathPrefix, "config", key],
            message: `Config '${key}' must include at least ${minSelected} valid selection(s).`,
          });
        } else {
          cleaned[key] = fieldRule.values.filter((v) => unique.includes(v));
        }
      }
    }
  }

  return cleaned;
}

const layoutBaseSchema = z
  .object({
    x: z.number().finite().min(0).max(4000),
    y: z.number().finite().min(0).max(10000),
    width: z.number().finite().min(64).max(2400),
    height: z.number().finite().min(64).max(1200),
    zIndex: z.number().int().min(1).max(10000),
    anchorX: z.number().finite().min(0).max(1).optional(),
    referenceWidth: z.number().finite().min(320).max(3840).optional(),
  })
  .strict();

const instanceBaseSchema = z
  .object({
    id: z.string().regex(INSTANCE_ID_REGEX, "Invalid instance ID format."),
    type: z.enum(WORKSPACE_COMPONENT_TYPES),
    visible: z.boolean(),
    layout: layoutBaseSchema,
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const workspaceSchema = z
  .object({
    format: z.literal(WORKSPACE_FORMAT),
    schemaVersion: z.literal(WORKSPACE_SCHEMA_VERSION),
    referenceWidth: z.number().finite().min(320).max(3840).optional().default(REFERENCE_CANVAS_WIDTH),
    instances: z.array(instanceBaseSchema).min(1).max(MAX_TOTAL_INSTANCES),
  })
  .strict()
  .superRefine((workspace, ctx) => {
    const seenIds = new Set();
    const countsByType = new Map();

    workspace.instances.forEach((inst, idx) => {
      const pathPrefix = ["instances", idx];

      if (inst.id === inst.type) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "id"],
          message: "Instance ID must not equal component type.",
        });
      }

      if (seenIds.has(inst.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "id"],
          message: `Duplicate instance ID '${inst.id}'.`,
        });
      } else {
        seenIds.add(inst.id);
      }

      const spec = WORKSPACE_COMPONENT_SPECS[inst.type];
      const nextCount = (countsByType.get(inst.type) || 0) + 1;
      countsByType.set(inst.type, nextCount);
      if (nextCount > spec.maxInstances) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "type"],
          message: `Component '${inst.type}' exceeds maxInstances (${spec.maxInstances}).`,
        });
      }

      const { minWidth, maxWidth, minHeight, maxHeight } = spec.limits;
      if (inst.layout.width < minWidth || inst.layout.width > maxWidth) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "layout", "width"],
          message: `Width for '${inst.type}' must be between ${minWidth} and ${maxWidth}.`,
        });
      }
      if (inst.layout.height < minHeight || inst.layout.height > maxHeight) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...pathPrefix, "layout", "height"],
          message: `Height for '${inst.type}' must be between ${minHeight} and ${maxHeight}.`,
        });
      }

      validateInstanceConfig(inst.type, inst.config, ctx, pathPrefix);
    });
  });

export const putWorkspaceBodySchema = z
  .object({
    expectedRevision: z.number().int().min(0).max(1_000_000_000),
    workspace: workspaceSchema,
  })
  .strict();

export const resetWorkspaceBodySchema = z
  .object({
    expectedRevision: z.number().int().min(0).max(1_000_000_000),
  })
  .strict();

export function validatePutWorkspacePayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_PAYLOAD",
      message: "Request body must be a JSON object.",
    };
  }

  if (hasForbiddenKeys(body)) {
    return {
      ok: false,
      status: 400,
      code: "FORBIDDEN_WORKSPACE_KEY",
      message: "Workspace payload contains forbidden object keys.",
    };
  }

  let serializedBytes = 0;
  try {
    serializedBytes = Buffer.byteLength(JSON.stringify(body.workspace ?? {}), "utf8");
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_PAYLOAD",
      message: "Workspace payload must be valid JSON.",
    };
  }

  if (serializedBytes > MAX_WORKSPACE_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "WORKSPACE_PAYLOAD_TOO_LARGE",
      message: `Workspace payload exceeds the ${Math.round(MAX_WORKSPACE_BYTES / 1024)} KB limit.`,
    };
  }

  const parsed = putWorkspaceBodySchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_PAYLOAD",
      message: parsed.error.issues[0]?.message || "Invalid workspace layout payload.",
      issues: parsed.error.issues.slice(0, 10).map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    };
  }

  return {
    ok: true,
    expectedRevision: parsed.data.expectedRevision,
    workspace: parsed.data.workspace,
  };
}

export function validateResetWorkspacePayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_PAYLOAD",
      message: "Request body must be a JSON object.",
    };
  }
  const parsed = resetWorkspaceBodySchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_WORKSPACE_PAYLOAD",
      message: parsed.error.issues[0]?.message || "Invalid reset payload.",
    };
  }
  return {
    ok: true,
    expectedRevision: parsed.data.expectedRevision,
  };
}
