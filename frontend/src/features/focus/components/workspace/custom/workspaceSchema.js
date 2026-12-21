import { getUserScopedKey } from "@services/userStateService";
import {
  COMPONENT_REGISTRY,
  getComponentDefinition,
  getComponentLimits,
} from "./componentRegistry.js";
import {
  SNAP_GRID,
  snapToGrid,
  findNearestFreePosition,
} from "./layoutEngine.js";

export const WORKSPACE_FORMAT = "athena.workspace";
export const WORKSPACE_SCHEMA_VERSION = 1;
export const WORKSPACE_KEY_FOCUS_CUSTOM = "focus_custom";
export const REFERENCE_CANVAS_WIDTH = 1200;

export const LEGACY_V3_STORAGE_BASE = "focus_custom_layout_v3";
export const WORKSPACE_V4_STORAGE_BASE = "focus_custom_workspace_v4";

const LEGACY_V3_DEFAULTS = [
  { type: "task", visible: true, x: 16, y: 16, width: 720, height: 176, zIndex: 1 },
  { type: "stats", visible: false, x: 752, y: 16, width: 432, height: 176, zIndex: 1 },
  { type: "timer", visible: true, x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
  { type: "controls", visible: true, x: 384, y: 208, width: 352, height: 192, zIndex: 2 },
  { type: "checklist", visible: true, x: 384, y: 416, width: 352, height: 384, zIndex: 2 },
  { type: "notes", visible: true, x: 752, y: 208, width: 432, height: 416, zIndex: 2 },
  { type: "progress", visible: false, x: 16, y: 640, width: 352, height: 256, zIndex: 1 },
  { type: "distractions", visible: false, x: 752, y: 640, width: 432, height: 256, zIndex: 1 },
  { type: "motivation", visible: false, x: 16, y: 816, width: 1168, height: 96, zIndex: 1 },
];

let fallbackIdCounter = 0;

export function generateInstanceId(type = "widget") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${type}-${crypto.randomUUID().slice(0, 8)}`;
  }
  fallbackIdCounter += 1;
  return `${type}-${Date.now().toString(36)}-${fallbackIdCounter}`;
}

function clampDimension(val, min, max, fallback) {
  const num = typeof val === "number" && Number.isFinite(val) ? val : fallback;
  const snapped = snapToGrid(num, SNAP_GRID);
  return Math.max(min, Math.min(max, snapped));
}

function clampCoordinate(val, fallback) {
  const num = typeof val === "number" && Number.isFinite(val) ? val : fallback;
  return Math.max(SNAP_GRID, snapToGrid(num, SNAP_GRID));
}

const FORBIDDEN_CONFIG_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function cloneDefaultConfig(rawDefaults = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawDefaults)) {
    out[k] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

export function getDefaultInstanceConfig(type) {
  const def = getComponentDefinition(type);
  return cloneDefaultConfig(def?.defaultConfig || {});
}

export function normalizeInstanceConfig(type, rawConfig) {
  const def = getComponentDefinition(type);
  const base = cloneDefaultConfig(def?.defaultConfig || {});
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
    return base;
  }

  const fieldsByKey = new Map(
    Array.isArray(def?.configFields) ? def.configFields.map((f) => [f.key, f]) : []
  );

  // Preserve unrelated compatible keys while excluding prototype keys
  for (const [key, val] of Object.entries(rawConfig)) {
    if (FORBIDDEN_CONFIG_KEYS.has(key)) continue;
    if (!fieldsByKey.has(key) && !(key in base)) {
      if (
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean" ||
        Array.isArray(val)
      ) {
        base[key] = Array.isArray(val) ? [...val] : val;
      }
    }
  }

  for (const field of fieldsByKey.values()) {
    const incoming = rawConfig[field.key];
    const defaultVal = base[field.key];

    if (incoming === undefined) continue;

    if (field.type === "boolean") {
      base[field.key] = typeof incoming === "boolean" ? incoming : Boolean(defaultVal);
    } else if (field.type === "select" || field.type === "clock-theme") {
      const validValues = new Set((field.options || []).map((o) => o.value));
      base[field.key] =
        typeof incoming === "string" && validValues.has(incoming)
          ? incoming
          : defaultVal;
    } else if (field.type === "text") {
      if (typeof incoming === "string") {
        const trimmed = incoming.trim();
        const maxLen = field.maxLength || 60;
        if (trimmed.length === 0 && !field.allowEmpty) {
          base[field.key] = defaultVal;
        } else {
          base[field.key] = trimmed.slice(0, maxLen);
        }
      } else {
        base[field.key] = defaultVal;
      }
    } else if (field.type === "multiselect") {
      const validOrder = (field.options || []).map((o) => o.value);
      const validSet = new Set(validOrder);
      const minSelected = field.minSelected ?? 1;
      if (Array.isArray(incoming)) {
        const chosenSet = new Set(
          incoming.filter((v) => typeof v === "string" && validSet.has(v))
        );
        const normalized = validOrder.filter((v) => chosenSet.has(v));
        base[field.key] =
          normalized.length >= minSelected
            ? normalized
            : Array.isArray(defaultVal)
              ? [...defaultVal]
              : validOrder;
      } else {
        base[field.key] = Array.isArray(defaultVal) ? [...defaultVal] : validOrder;
      }
    }
  }

  return base;
}

export function normalizeInstanceLayout(type, rawLayout = {}) {
  const def = getComponentDefinition(type);
  const limits = getComponentLimits(type);
  const defaultSize = def?.defaultSize || { width: 352, height: 256 };

  const layout = {
    x: clampCoordinate(rawLayout?.x, SNAP_GRID),
    y: clampCoordinate(rawLayout?.y, SNAP_GRID),
    width: clampDimension(rawLayout?.width, limits.minWidth, limits.maxWidth, defaultSize.width),
    height: clampDimension(rawLayout?.height, limits.minHeight, limits.maxHeight, defaultSize.height),
    zIndex:
      typeof rawLayout?.zIndex === "number" && Number.isFinite(rawLayout.zIndex)
        ? Math.max(1, Math.round(rawLayout.zIndex))
        : 1,
  };

  if (typeof rawLayout?.anchorX === "number" && Number.isFinite(rawLayout.anchorX)) {
    layout.anchorX = Math.round(Math.max(0, Math.min(1, rawLayout.anchorX)) * 1_000_000) / 1_000_000;
  }

  if (
    typeof rawLayout?.referenceWidth === "number" &&
    Number.isFinite(rawLayout.referenceWidth) &&
    rawLayout.referenceWidth > SNAP_GRID * 2
  ) {
    layout.referenceWidth = Math.round(rawLayout.referenceWidth);
  }

  return layout;
}

export function createDefaultWorkspace() {
  return {
    format: WORKSPACE_FORMAT,
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    referenceWidth: REFERENCE_CANVAS_WIDTH,
    instances: LEGACY_V3_DEFAULTS.map((entry) => ({
      id: `default-${entry.type}`,
      type: entry.type,
      visible: entry.visible,
      layout: normalizeInstanceLayout(entry.type, entry),
      config: normalizeInstanceConfig(entry.type, {}),
    })),
  };
}

export function getMaxZIndex(instances) {
  let max = 1;
  for (let i = 0; i < instances.length; i++) {
    const z = instances[i]?.layout?.zIndex ?? instances[i]?.zIndex ?? 1;
    if (z > max) max = z;
  }
  return max;
}

export function createComponentInstance(
  type,
  { existingInstances = [], containerWidth = REFERENCE_CANVAS_WIDTH, config = {}, id = null } = {}
) {
  const def = getComponentDefinition(type);
  if (!def) return null;

  const sameTypeCount = existingInstances.filter((inst) => inst.type === type).length;
  if (sameTypeCount >= (def.maxInstances ?? 1)) {
    return null;
  }

  const usedIds = new Set(existingInstances.map((inst) => String(inst.id)));
  let nextId = typeof id === "string" && id.trim() && id.trim() !== type ? id.trim() : generateInstanceId(type);
  while (usedIds.has(nextId)) {
    nextId = generateInstanceId(type);
  }

  const width = def.defaultSize.width;
  const height = def.defaultSize.height;
  const otherVisible = existingInstances.filter((inst) => inst.visible);

  const pos = findNearestFreePosition({
    targetX: SNAP_GRID,
    targetY: SNAP_GRID,
    width,
    height,
    otherWidgets: otherVisible,
    containerWidth: Math.max(containerWidth || REFERENCE_CANVAS_WIDTH, width + SNAP_GRID * 2),
  });

  const nextZ = getMaxZIndex(existingInstances) + 1;

  return {
    id: nextId,
    type,
    visible: true,
    layout: normalizeInstanceLayout(type, {
      x: pos.x,
      y: pos.y,
      width,
      height,
      zIndex: nextZ,
    }),
    config: normalizeInstanceConfig(type, config),
  };
}

/**
 * Deterministic legacy v3 array -> versioned v1 multi-instance workspace migration.
 * Preserves hidden components, coordinates, sizes, and uses deterministic IDs so
 * repeated migrations of the same v3 array never duplicate components.
 */
export function migrateLegacyV3Layout(rawV3Array) {
  if (!Array.isArray(rawV3Array) || rawV3Array.length === 0) {
    return createDefaultWorkspace();
  }

  const seenLegacyTypes = new Set();
  const instances = [];

  for (const rawItem of rawV3Array) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const legacyType = typeof rawItem.id === "string" ? rawItem.id : null;
    if (!legacyType || !COMPONENT_REGISTRY[legacyType] || seenLegacyTypes.has(legacyType)) {
      continue;
    }
    seenLegacyTypes.add(legacyType);

    const defaults = LEGACY_V3_DEFAULTS.find((d) => d.type === legacyType);
    instances.push({
      id: `legacy-${legacyType}-1`,
      type: legacyType,
      visible: typeof rawItem.visible === "boolean" ? rawItem.visible : defaults?.visible ?? true,
      layout: normalizeInstanceLayout(legacyType, {
        x: typeof rawItem.x === "number" ? rawItem.x : defaults?.x,
        y: typeof rawItem.y === "number" ? rawItem.y : defaults?.y,
        width: typeof rawItem.width === "number" ? rawItem.width : defaults?.width,
        height: typeof rawItem.height === "number" ? rawItem.height : defaults?.height,
        zIndex: typeof rawItem.zIndex === "number" ? rawItem.zIndex : defaults?.zIndex,
      }),
      config: normalizeInstanceConfig(legacyType, {}),
    });
  }

  // Ensure any newer built-in registry entries missing from older v3 snapshots remain available (hidden if not default visible)
  for (const defaultEntry of LEGACY_V3_DEFAULTS) {
    if (!seenLegacyTypes.has(defaultEntry.type)) {
      instances.push({
        id: `legacy-${defaultEntry.type}-1`,
        type: defaultEntry.type,
        visible: defaultEntry.visible,
        layout: normalizeInstanceLayout(defaultEntry.type, defaultEntry),
        config: normalizeInstanceConfig(defaultEntry.type, {}),
      });
    }
  }

  return {
    format: WORKSPACE_FORMAT,
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    referenceWidth: REFERENCE_CANVAS_WIDTH,
    instances,
  };
}

/**
 * Normalizes and validates either a versioned v1 workspace object or a legacy v3 array.
 */
export function sanitizeWorkspace(raw) {
  if (!raw) return createDefaultWorkspace();
  if (Array.isArray(raw)) {
    return migrateLegacyV3Layout(raw);
  }
  if (typeof raw !== "object" || !Array.isArray(raw.instances)) {
    return createDefaultWorkspace();
  }

  const usedIds = new Set();
  const countByType = new Map();
  const instances = [];

  for (const rawInst of raw.instances) {
    if (!rawInst || typeof rawInst !== "object") continue;
    const type = typeof rawInst.type === "string" ? rawInst.type : null;
    const def = getComponentDefinition(type);
    if (!def) continue;

    const currentCount = countByType.get(type) || 0;
    if (currentCount >= (def.maxInstances ?? 1)) continue;
    countByType.set(type, currentCount + 1);

    let instanceId =
      typeof rawInst.id === "string" && rawInst.id.trim() && rawInst.id.trim() !== type
        ? rawInst.id.trim()
        : generateInstanceId(type);
    while (usedIds.has(instanceId)) {
      instanceId = generateInstanceId(type);
    }
    usedIds.add(instanceId);

    instances.push({
      id: instanceId,
      type,
      visible: typeof rawInst.visible === "boolean" ? rawInst.visible : true,
      layout: normalizeInstanceLayout(type, rawInst.layout || rawInst),
      config: normalizeInstanceConfig(type, rawInst.config),
    });
  }

  if (instances.length === 0) {
    return createDefaultWorkspace();
  }

  return {
    format: WORKSPACE_FORMAT,
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    referenceWidth:
      typeof raw.referenceWidth === "number" && Number.isFinite(raw.referenceWidth)
        ? raw.referenceWidth
        : REFERENCE_CANVAS_WIDTH,
    instances,
  };
}

export function getWorkspaceStorageKeys(userId) {
  return {
    v4Key: getUserScopedKey(WORKSPACE_V4_STORAGE_BASE, userId),
    v3Key: getUserScopedKey(LEGACY_V3_STORAGE_BASE, userId),
  };
}

export function isWorkspaceEnvelope(raw) {
  return Boolean(
    raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      raw.workspace &&
      typeof raw.workspace === "object" &&
      !Array.isArray(raw.workspace) &&
      Array.isArray(raw.workspace.instances)
  );
}

export function createWorkspaceEnvelope({
  workspace,
  revision = 0,
  dirty = false,
  updatedAt = null,
}) {
  return {
    revision: Number.isInteger(revision) && revision >= 0 ? revision : 0,
    dirty: Boolean(dirty),
    updatedAt: typeof updatedAt === "string" && updatedAt ? updatedAt : null,
    workspace,
  };
}

export function writeWorkspaceEnvelope(userId, envelope) {
  const { v4Key } = getWorkspaceStorageKeys(userId);
  if (typeof localStorage === "undefined") return false;
  const payload = createWorkspaceEnvelope(envelope);
  localStorage.setItem(v4Key, JSON.stringify(payload));
  return true;
}

/**
 * Loads user-scoped versioned workspace envelope from v4 storage:
 * - Reads `{ revision, dirty, updatedAt, workspace }` envelope when present
 * - Adapts pre-CW-3 unwrapped v4 `{ format, schemaVersion, instances }` cleanly as dirty rev 0
 * - Migrates legacy v3 array deterministically while retaining v3 backup untouched
 */
export function loadWorkspaceEnvelopeForUser(userId) {
  const { v4Key, v3Key } = getWorkspaceStorageKeys(userId);

  if (typeof localStorage === "undefined") {
    return {
      envelope: createWorkspaceEnvelope({
        workspace: createDefaultWorkspace(),
        revision: 0,
        dirty: false,
        updatedAt: null,
      }),
      v4Key,
      v3Key,
      source: "default",
      migrated: false,
    };
  }

  try {
    const rawV4 = localStorage.getItem(v4Key);
    if (rawV4) {
      const parsedV4 = JSON.parse(rawV4);
      if (isWorkspaceEnvelope(parsedV4)) {
        return {
          envelope: createWorkspaceEnvelope({
            workspace: sanitizeWorkspace(parsedV4.workspace),
            revision: parsedV4.revision,
            dirty: Boolean(parsedV4.dirty),
            updatedAt: parsedV4.updatedAt,
          }),
          v4Key,
          v3Key,
          source: "envelope",
          migrated: false,
        };
      }
      if (Array.isArray(parsedV4)) {
        return {
          envelope: createWorkspaceEnvelope({
            workspace: migrateLegacyV3Layout(parsedV4),
            revision: 0,
            dirty: true,
            updatedAt: null,
          }),
          v4Key,
          v3Key,
          source: "migrated_v3_in_v4",
          migrated: true,
        };
      }
      if (parsedV4 && typeof parsedV4 === "object" && Array.isArray(parsedV4.instances)) {
        return {
          envelope: createWorkspaceEnvelope({
            workspace: sanitizeWorkspace(parsedV4),
            revision: 0,
            dirty: true,
            updatedAt: null,
          }),
          v4Key,
          v3Key,
          source: "local_v4",
          migrated: false,
        };
      }
    }
  } catch {
    // Fall through to v3 migration check if v4 JSON is malformed
  }

  try {
    const rawV3 = localStorage.getItem(v3Key);
    if (rawV3) {
      const parsedV3 = JSON.parse(rawV3);
      if (Array.isArray(parsedV3) && parsedV3.length > 0) {
        const migrated = migrateLegacyV3Layout(parsedV3);
        const envelope = createWorkspaceEnvelope({
          workspace: migrated,
          revision: 0,
          dirty: true,
          updatedAt: null,
        });
        try {
          localStorage.setItem(v4Key, JSON.stringify(envelope));
        } catch {
          // Keep returning migrated workspace in memory while leaving v3 untouched
        }
        return { envelope, v4Key, v3Key, source: "migrated_v3", migrated: true };
      }
    }
  } catch {
    // Fall back to default workspace
  }

  return {
    envelope: createWorkspaceEnvelope({
      workspace: createDefaultWorkspace(),
      revision: 0,
      dirty: false,
      updatedAt: null,
    }),
    v4Key,
    v3Key,
    source: "default",
    migrated: false,
  };
}

/**
 * Loads user-scoped workspace from v4 storage, migrating legacy v3 storage if needed.
 * Retains v3 storage key until v4 save succeeds (and preserves v3 backup even after saving v4).
 */
export function loadWorkspaceForUser(userId) {
  const { envelope, v4Key, v3Key, migrated } = loadWorkspaceEnvelopeForUser(userId);
  return {
    workspace: envelope.workspace,
    revision: envelope.revision,
    dirty: envelope.dirty,
    updatedAt: envelope.updatedAt,
    v4Key,
    v3Key,
    migrated,
  };
}
