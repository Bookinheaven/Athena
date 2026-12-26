import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, "../..");

const themeModalState = vi.hoisted(() => ({ showThemeModal: false }));
const hookRuntime = vi.hoisted(() => ({ current: null }));

function createMiniReact() {
  const states = new Map();
  let currentId = null;

  function ensure(id) {
    if (!states.has(id)) {
      states.set(id, { vals: [], idx: 0, effects: [], effIdx: 0 });
    }
    return states.get(id);
  }

  return {
    runNode(id, fn) {
      const s = ensure(id);
      s.idx = 0;
      s.effIdx = 0;
      const prev = currentId;
      currentId = id;
      try {
        return fn();
      } finally {
        currentId = prev;
      }
    },
    useState(init) {
      const s = ensure(currentId);
      const i = s.idx++;
      if (!(i in s.vals)) {
        s.vals[i] = typeof init === "function" ? init() : init;
      }
      return [
        s.vals[i],
        (u) => {
          s.vals[i] = typeof u === "function" ? u(s.vals[i]) : u;
        },
      ];
    },
    useEffect(fn) {
      const s = ensure(currentId);
      const i = s.effIdx++;
      s.effects[i] = fn;
    },
    flushEffects(id) {
      const s = ensure(id);
      for (const fn of s.effects) {
        if (typeof fn === "function") fn();
      }
    },
  };
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useState: (i) => (hookRuntime.current ? hookRuntime.current.useState(i) : actual.useState(i)),
    useEffect: (f, d) => (hookRuntime.current ? hookRuntime.current.useEffect(f, d) : actual.useEffect(f, d)),
  };
});

vi.mock("@contexts/ThemeContext", () => ({
  ThemeProvider: ({ children }) => children,
  useTheme: () => ({ showThemeModal: themeModalState.showThemeModal }),
}));

function collectElements(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) collectElements(node.props.children, predicate, acc);
  return acc;
}

describe("Batch 2.3 — Bundle Splitting, Lazy Routes & Theme Catalog Metadata", () => {
  beforeEach(() => {
    hookRuntime.current = createMiniReact();
    themeModalState.showThemeModal = false;
    vi.clearAllMocks();
  });

  afterEach(() => {
    hookRuntime.current = null;
    vi.restoreAllMocks();
  });

  it("App.jsx splits all 7 authenticated routes + ThemeSelectorModal and preserves BrowserRouter/HashRouter & guards", () => {
    const appSrc = fs.readFileSync(path.join(FRONTEND_DIR, "src/App.jsx"), "utf8");
    const userLayoutSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/pages/layouts/UserLayout.jsx"),
      "utf8"
    );

    // Electron file:// HashRouter + web BrowserRouter preserved
    expect(appSrc).toContain("isPackagedDesktop");
    expect(appSrc).toContain("HashRouter");
    expect(appSrc).toContain("BrowserRouter");

    // Auth & admin guards preserved
    expect(appSrc).toContain("<Route element={<ProtectedRoute />}>");
    expect(appSrc).toContain('<Route element={<RoleRoute allowedRoles={["admin"]} />}>');

    // All 7 routes lazily loaded
    const lazyTargets = [
      "@/pages/user/dashboard/UserDashboard",
      "@/pages/user/planner/Planner",
      "@/pages/user/focus/FocusSession",
      "@/pages/user/sessions/SessionHistory",
      "@/pages/user/settings/Settings",
      "@/pages/user/profile/Profile",
      "@/pages/admin/dashboard/AdminDashboard",
    ];
    for (const target of lazyTargets) {
      expect(appSrc).toContain(`lazyRoute(() => import("${target}"))`);
    }

    // ThemeSelectorModal lazily loaded on demand
    expect(appSrc).toContain('lazy(() => import("@/components/customs/ThemeSelectorModal"))');
    expect(appSrc).toContain("<ThemeSelectorModalHost />");

    // UserLayout imports FocusProvider directly (not the @/features/focus UI + TipTap barrel)
    expect(userLayoutSrc).toContain("@/features/focus/contexts/FocusContext.jsx");
    expect(userLayoutSrc).not.toMatch(/from\s+["']@\/features\/focus["']/);
  });

  it("catalog.js uses virtual:theme-tokens build metadata without bundling ?raw CSS stylesheets", () => {
    const catalogSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/styles/themes/catalog.js"),
      "utf8"
    );
    expect(catalogSrc).toContain('import THEME_TOKENS from "virtual:theme-tokens"');
    expect(catalogSrc).not.toContain("?raw");
  });

  it("LazyRouteErrorBoundary catches failed lazy chunk imports and recovers via Retry without blank screens", async () => {
    hookRuntime.current = null;
    const {
      LazyRouteErrorBoundary,
      RouteLoadingFallback,
      lazyRoute,
    } = await import("../components/RouteFallback.jsx");

    // Theme-aware fallback uses semantic theme classes
    const fallbackEl = RouteLoadingFallback({ label: "Loading Planner..." });
    expect(fallbackEl.props.className).toContain("bg-background");
    expect(fallbackEl.props.className).toContain("text-foreground");

    // Verify ErrorBoundary state derivation & retry callback
    const err = new Error("ChunkLoadError: Loading chunk 42 failed");
    const derived = LazyRouteErrorBoundary.getDerivedStateFromError(err);
    expect(derived).toEqual({ hasError: true, error: err });

    const onRetry = vi.fn();
    const boundary = new LazyRouteErrorBoundary({ onRetry, children: "ok" });
    boundary.state = derived;
    boundary.setState = (next) => {
      boundary.state = { ...boundary.state, ...next };
    };

    const errorTree = boundary.render();
    const buttons = collectElements(errorTree, (n) => n.props?.onClick);
    expect(buttons.length).toBe(2); // Try Again + Reload App

    // Trigger Try Again -> clears error state and invokes retry handler
    buttons[0].props.onClick();
    expect(boundary.state.hasError).toBe(false);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // lazyRoute exposes a valid wrapper component cleanly
    const loader = vi.fn().mockResolvedValue({ default: () => "loaded" });
    const LazyComp = lazyRoute(loader);
    expect(typeof LazyComp).toBe("function");
  });

  it("ThemeSelectorModalHost mounts lazy modal only after showThemeModal opens and stays mounted for exit animations", async () => {
    const { ThemeSelectorModalHost } = await import("../App.jsx");

    // Initially closed: returns null so lazy ThemeSelectorModal chunk is NOT requested
    const closedOut = hookRuntime.current.runNode("host", () => ThemeSelectorModalHost());
    hookRuntime.current.flushEffects("host");
    expect(closedOut).toBeNull();

    // Open modal -> renders ErrorBoundary + Suspense around lazy ThemeSelectorModal
    themeModalState.showThemeModal = true;
    const openOut = hookRuntime.current.runNode("host", () => ThemeSelectorModalHost());
    hookRuntime.current.flushEffects("host");
    expect(openOut).not.toBeNull();

    // Close modal afterwards -> remains mounted (hasOpened === true) so exit animation can finish
    themeModalState.showThemeModal = false;
    const afterCloseOut = hookRuntime.current.runNode("host", () => ThemeSelectorModalHost());
    expect(afterCloseOut).not.toBeNull();
  });
});
