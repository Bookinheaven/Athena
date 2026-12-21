/**
 * Pure data-only workspace contract matching frontend `componentRegistry.js`
 * and `workspaceSchema.js`. Zero React/UI imports so backend deployments stay self-contained.
 */

export const WORKSPACE_FORMAT = "athena.workspace";
export const WORKSPACE_SCHEMA_VERSION = 1;
export const REFERENCE_CANVAS_WIDTH = 1200;
export const MAX_WORKSPACE_BYTES = 64 * 1024; // 64 KB serialized JSON limit
export const MAX_TOTAL_INSTANCES = 17; // Sum of per-type maxInstances across all 9 component types

export const ALLOWED_WORKSPACE_KEYS = new Set(["focus_custom"]);

export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const APPEARANCE_DEFAULTS = {
  surfaceStyle: "transparent",
  borderStyle: "none",
  cornerRadius: "2xl",
  contentPadding: "comfortable",
};

const APPEARANCE_CONFIG_SCHEMA = {
  surfaceStyle: { type: "enum", values: ["transparent", "subtle", "card", "glass"] },
  borderStyle: { type: "enum", values: ["none", "subtle", "solid", "accent"] },
  cornerRadius: { type: "enum", values: ["none", "md", "lg", "2xl"] },
  contentPadding: { type: "enum", values: ["none", "compact", "comfortable", "spacious"] },
};

export const WORKSPACE_COMPONENT_SPECS = {
  task: {
    maxInstances: 1,
    limits: { minWidth: 320, minHeight: 112, maxWidth: 2400, maxHeight: 400 },
    defaultLayout: { x: 16, y: 16, width: 720, height: 176, zIndex: 1 },
    defaultVisible: true,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      compactMode: false,
      titleSize: "md",
      alignment: "center",
      showSourceBadge: true,
      showSegmentBadge: true,
      showBreakHint: true,
      allowInlineTitleEdit: true,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      compactMode: { type: "boolean" },
      showSourceBadge: { type: "boolean" },
      showSegmentBadge: { type: "boolean" },
      showBreakHint: { type: "boolean" },
      allowInlineTitleEdit: { type: "boolean" },
      titleSize: { type: "enum", values: ["sm", "md", "lg", "xl"] },
      alignment: { type: "enum", values: ["left", "center", "right"] },
    },
  },
  stats: {
    maxInstances: 2,
    limits: { minWidth: 272, minHeight: 112, maxWidth: 1400, maxHeight: 512 },
    defaultLayout: { x: 752, y: 16, width: 432, height: 176, zIndex: 1 },
    defaultVisible: false,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      showHeader: true,
      customTitle: "Session Metrics",
      showGoalPill: true,
      visibleMetrics: ["focusSegments", "breakSegments", "pauses", "elapsed"],
      columns: "auto",
      tileStyle: "minimal",
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showHeader: { type: "boolean" },
      customTitle: { type: "string", maxLength: 40, allowEmpty: false },
      showGoalPill: { type: "boolean" },
      visibleMetrics: {
        type: "multiselect",
        values: ["focusSegments", "breakSegments", "pauses", "elapsed"],
        minSelected: 1,
      },
      tileStyle: { type: "enum", values: ["minimal", "card"] },
      columns: { type: "enum", values: ["auto", "1", "2", "4"] },
    },
  },
  timer: {
    maxInstances: 2,
    limits: { minWidth: 272, minHeight: 240, maxWidth: 800, maxHeight: 720 },
    defaultLayout: { x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
    defaultVisible: true,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      clockTheme: "classic",
      dialSize: "standard",
      showRing: true,
      ringBehavior: "countdown",
      ringThickness: "standard",
      showRingGlow: true,
      showPhaseBadge: true,
      showDurationPresets: true,
      showSegmentCounters: true,
      showAmbientGlow: false,
      glowIntensity: "standard",
      glowSpread: "standard",
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      clockTheme: { type: "enum", values: ["classic", "digital", "minimal", "segmented"] },
      dialSize: { type: "enum", values: ["compact", "standard", "large"] },
      showRing: { type: "boolean" },
      ringBehavior: { type: "enum", values: ["countdown", "fill"] },
      ringThickness: { type: "enum", values: ["thin", "standard", "bold"] },
      showRingGlow: { type: "boolean" },
      showPhaseBadge: { type: "boolean" },
      showDurationPresets: { type: "boolean" },
      showSegmentCounters: { type: "boolean" },
      showAmbientGlow: { type: "boolean" },
      glowIntensity: { type: "enum", values: ["subtle", "standard", "vivid"] },
      glowSpread: { type: "enum", values: ["tight", "standard", "wide"] },
    },
  },
  controls: {
    maxInstances: 1,
    limits: { minWidth: 272, minHeight: 112, maxWidth: 1000, maxHeight: 420 },
    defaultLayout: { x: 384, y: 208, width: 352, height: 192, zIndex: 2 },
    defaultVisible: true,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      dockStyle: "minimal",
      alignment: "center",
      compactLayout: false,
      showBreakReadyHint: true,
      showShortcutHints: true,
      showPauseReasons: true,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      compactLayout: { type: "boolean" },
      showBreakReadyHint: { type: "boolean" },
      showShortcutHints: { type: "boolean" },
      showPauseReasons: { type: "boolean" },
      dockStyle: { type: "enum", values: ["minimal", "soft", "pill"] },
      alignment: { type: "enum", values: ["left", "center", "right"] },
    },
  },
  checklist: {
    maxInstances: 4,
    limits: { minWidth: 272, minHeight: 192, maxWidth: 1400, maxHeight: 900 },
    defaultLayout: { x: 384, y: 416, width: 352, height: 384, zIndex: 2 },
    defaultVisible: true,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      showHeader: true,
      customTitle: "Task Checklist",
      showCounter: true,
      statusFilter: "all",
      hideCompleted: false,
      showQuickAdd: true,
      showStatusBadge: true,
      compactItems: false,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showHeader: { type: "boolean" },
      customTitle: { type: "string", maxLength: 40, allowEmpty: false },
      showCounter: { type: "boolean" },
      statusFilter: { type: "enum", values: ["all", "active", "in_progress", "completed"] },
      hideCompleted: { type: "boolean" },
      showQuickAdd: { type: "boolean" },
      showStatusBadge: { type: "boolean" },
      compactItems: { type: "boolean" },
    },
  },
  notes: {
    maxInstances: 4,
    limits: { minWidth: 288, minHeight: 208, maxWidth: 1600, maxHeight: 960 },
    defaultLayout: { x: 752, y: 208, width: 432, height: 416, zIndex: 2 },
    defaultVisible: true,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      showHeader: true,
      customTitle: "Focus Scratchpad",
      defaultScope: "all",
      showTaskSelector: true,
      showSearch: true,
      showFormattingBar: true,
      showTimestamps: true,
      showNotePreview: true,
      compactEditor: false,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showHeader: { type: "boolean" },
      customTitle: { type: "string", maxLength: 40, allowEmpty: false },
      defaultScope: { type: "enum", values: ["all", "general"] },
      showTaskSelector: { type: "boolean" },
      showSearch: { type: "boolean" },
      showFormattingBar: { type: "boolean" },
      showTimestamps: { type: "boolean" },
      showNotePreview: { type: "boolean" },
      compactEditor: { type: "boolean" },
    },
  },
  progress: {
    maxInstances: 1,
    limits: { minWidth: 272, minHeight: 160, maxWidth: 1200, maxHeight: 720 },
    defaultLayout: { x: 16, y: 640, width: 352, height: 256, zIndex: 1 },
    defaultVisible: false,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      showHeader: true,
      customTitle: "Active Focus",
      statusScope: "in_progress",
      showSegmentCard: true,
      showFooterSummary: true,
      compactItems: false,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showHeader: { type: "boolean" },
      customTitle: { type: "string", maxLength: 40, allowEmpty: false },
      statusScope: { type: "enum", values: ["in_progress", "not_started"] },
      showSegmentCard: { type: "boolean" },
      showFooterSummary: { type: "boolean" },
      compactItems: { type: "boolean" },
    },
  },
  distractions: {
    maxInstances: 1,
    limits: { minWidth: 272, minHeight: 144, maxWidth: 1200, maxHeight: 600 },
    defaultLayout: { x: 752, y: 640, width: 432, height: 256, zIndex: 1 },
    defaultVisible: false,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      showHeader: true,
      customTitle: "Distraction Log",
      showCounter: true,
      showPresets: true,
      presetColumns: "3",
      showCustomInput: true,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showHeader: { type: "boolean" },
      customTitle: { type: "string", maxLength: 40, allowEmpty: false },
      showCounter: { type: "boolean" },
      showPresets: { type: "boolean" },
      presetColumns: { type: "enum", values: ["2", "3"] },
      showCustomInput: { type: "boolean" },
    },
  },
  motivation: {
    maxInstances: 1,
    limits: { minWidth: 288, minHeight: 64, maxWidth: 2400, maxHeight: 320 },
    defaultLayout: { x: 16, y: 816, width: 1168, height: 96, zIndex: 1 },
    defaultVisible: false,
    defaultConfig: {
      ...APPEARANCE_DEFAULTS,
      contentPadding: "compact",
      backdropStyle: "none",
      textAlign: "center",
      fontSize: "md",
      showQuoteIcon: true,
      showRefreshButton: true,
      showAuthor: true,
      compact: false,
    },
    configSpec: {
      ...APPEARANCE_CONFIG_SCHEMA,
      showQuoteIcon: { type: "boolean" },
      showAuthor: { type: "boolean" },
      showRefreshButton: { type: "boolean" },
      compact: { type: "boolean" },
      backdropStyle: { type: "enum", values: ["none", "subtle", "card"] },
      textAlign: { type: "enum", values: ["left", "center", "right"] },
      fontSize: { type: "enum", values: ["sm", "md", "lg"] },
    },
  },
};

export const WORKSPACE_COMPONENT_TYPES = Object.keys(WORKSPACE_COMPONENT_SPECS);

export function createDefaultWorkspacePayload(workspaceKey = "focus_custom") {
  if (workspaceKey !== "focus_custom") {
    throw new Error(`Unsupported workspace key: ${workspaceKey}`);
  }
  return {
    format: WORKSPACE_FORMAT,
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    referenceWidth: REFERENCE_CANVAS_WIDTH,
    instances: Object.entries(WORKSPACE_COMPONENT_SPECS).map(([type, spec]) => ({
      id: `default-${type}`,
      type,
      visible: spec.defaultVisible,
      layout: { ...spec.defaultLayout },
      config: Object.fromEntries(
        Object.entries(spec.defaultConfig).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v])
      ),
    })),
  };
}
