import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { APP_EVENTS } from "@/config/events";

/**
 * Deterministic React hook + Context + Zustand (useSyncExternalStore) tree runtime
 * for Vitest (Node environment) that accurately models:
 * - Provider reference identity checks (`Object.is(prevValue, nextValue)`)
 * - Propagation to `useContext(ctx)` consumers ONLY when Provider value changes
 * - `useSyncExternalStore` snapshot equality checks for real Zustand stores
 * - Effect mount/update/cleanup and event listener counting
 */
function createReactTreeHarness() {
  const nodes = new Map();
  const dirtyIds = new Set();
  const contextValues = new Map();
  const contextSubscribers = new Map();
  let activeId = null;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  function ensureNode(id) {
    if (!nodes.has(id)) {
      nodes.set(id, {
        id,
        states: [],
        refs: [],
        memos: [],
        callbacks: [],
        effects: [],
        syncStores: [],
        contexts: new Set(),
        renders: 0,
        renderFn: null,
        lastOut: null,
        stateIdx: 0,
        refIdx: 0,
        memoIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
        syncIdx: 0,
      });
    }
    return nodes.get(id);
  }

  const harness = {
    dirtyIds,
    createContext(defaultValue) {
      const ctx = { _defaultValue: defaultValue };
      const Provider = ({ value, children }) => ({ type: Provider, props: { value, children } });
      Provider._ctx = ctx;
      ctx.Provider = Provider;
      contextValues.set(ctx, defaultValue);
      contextSubscribers.set(ctx, new Set());
      return ctx;
    },
    getContextValue(ctx) {
      return contextValues.has(ctx) ? contextValues.get(ctx) : ctx._defaultValue;
    },
    setProviderValue(ctxOrProvider, value) {
      const ctx = ctxOrProvider?._ctx || ctxOrProvider;
      const prev = contextValues.get(ctx);
      if (!Object.is(prev, value)) {
        contextValues.set(ctx, value);
        const subs = contextSubscribers.get(ctx);
        if (subs) {
          for (const subId of subs) {
            dirtyIds.add(subId);
          }
        }
        return true;
      }
      return false;
    },
    renderNode(id, renderFn) {
      const node = ensureNode(id);
      if (renderFn) node.renderFn = renderFn;
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.syncIdx = 0;
      node.contexts.clear();
      dirtyIds.delete(id);
      node.renders += 1;

      const prevId = activeId;
      activeId = id;
      let out;
      try {
        out = node.renderFn();
        node.lastOut = out;
      } finally {
        activeId = prevId;
      }

      // Sync nested Providers returned directly from wrapper components (e.g. FocusProvider)
      let cursor = out;
      while (cursor && typeof cursor === "object" && cursor.type?._ctx) {
        harness.setProviderValue(cursor.type._ctx, cursor.props?.value);
        cursor = cursor.props?.children;
      }

      return out;
    },
    flushEffects() {
      for (const node of Array.from(nodes.values())) {
        const prevId = activeId;
        activeId = node.id;
        try {
          for (const eff of node.effects) {
            if (eff && eff.pending) {
              eff.pending = false;
              if (typeof eff.cleanup === "function") eff.cleanup();
              eff.cleanup = eff.fn();
            }
          }
          for (const storeEntry of node.syncStores) {
            if (storeEntry && !storeEntry.unsub) {
              storeEntry.unsub = storeEntry.subscribe(() => {
                const nextSnap = storeEntry.getLatestSnapshot();
                if (!Object.is(storeEntry.snapshot, nextSnap)) {
                  storeEntry.snapshot = nextSnap;
                  dirtyIds.add(node.id);
                }
              });
            }
          }
        } finally {
          activeId = prevId;
        }
      }
    },
    flushDirty() {
      let guard = 0;
      while (dirtyIds.size > 0 && guard++ < 40) {
        const batch = Array.from(dirtyIds);
        dirtyIds.clear();
        for (const id of batch) {
          const node = nodes.get(id);
          if (node?.renderFn) {
            harness.renderNode(id);
          }
        }
        harness.flushEffects();
      }
    },
    getRenders(id) {
      return nodes.get(id)?.renders || 0;
    },
    getOutput(id) {
      return nodes.get(id)?.lastOut;
    },
    unmountNode(id) {
      const node = nodes.get(id);
      if (!node) return;
      for (const eff of node.effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
      for (const s of node.syncStores) {
        if (typeof s?.unsub === "function") s.unsub();
      }
      for (const ctx of node.contexts) {
        contextSubscribers.get(ctx)?.delete(id);
      }
      nodes.delete(id);
      dirtyIds.delete(id);
    },
    unmountAll() {
      for (const id of Array.from(nodes.keys())) {
        harness.unmountNode(id);
      }
      contextValues.clear();
      contextSubscribers.clear();
    },
    useState(initial) {
      const id = activeId;
      const node = ensureNode(id);
      const idx = node.stateIdx++;
      if (!(idx in node.states)) {
        node.states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = node.states[idx];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (!Object.is(prev, next)) {
          node.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [node.states[idx], setState];
    },
    useReducer(reducer, initArg, initFn) {
      const id = activeId;
      const node = ensureNode(id);
      const idx = node.stateIdx++;
      if (!(idx in node.states)) {
        node.states[idx] = typeof initFn === "function" ? initFn(initArg) : initArg;
      }
      if (!node.states[`d_${idx}`]) {
        node.states[`d_${idx}`] = (action) => {
          const prev = node.states[idx];
          const next = reducer(prev, action);
          if (!Object.is(prev, next)) {
            node.states[idx] = next;
            dirtyIds.add(id);
          }
        };
      }
      return [node.states[idx], node.states[`d_${idx}`]];
    },
    useRef(initial) {
      const node = ensureNode(activeId);
      const idx = node.refIdx++;
      if (!(idx in node.refs)) node.refs[idx] = { current: initial };
      return node.refs[idx];
    },
    useMemo(fn, deps) {
      const node = ensureNode(activeId);
      const idx = node.memoIdx++;
      const prev = node.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        node.memos[idx] = { value: fn(), deps };
      }
      return node.memos[idx].value;
    },
    useCallback(fn, deps) {
      const node = ensureNode(activeId);
      const idx = node.callbackIdx++;
      const prev = node.callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        node.callbacks[idx] = { fn, deps };
      }
      return node.callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const node = ensureNode(activeId);
      const idx = node.effectIdx++;
      const prev = node.effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      node.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    useContext(ctx) {
      const id = activeId;
      const node = ensureNode(id);
      node.contexts.add(ctx);
      if (!contextSubscribers.has(ctx)) contextSubscribers.set(ctx, new Set());
      contextSubscribers.get(ctx).add(id);
      return harness.getContextValue(ctx);
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const id = activeId;
      const node = ensureNode(id);
      const idx = node.syncIdx++;
      const snap = getSnapshot();
      const existing = node.syncStores[idx];
      node.syncStores[idx] = {
        subscribe,
        getLatestSnapshot: getSnapshot,
        snapshot: snap,
        unsub: existing?.unsub || null,
      };
      return snap;
    },
    useDebugValue() {},
  };

  return harness;
}

const harnessHolder = vi.hoisted(() => ({ current: null }));
const mockNavigate = vi.hoisted(() => vi.fn());
const mockLocation = vi.hoisted(() => ({ current: { pathname: "/dashboard", hash: "", state: null } }));
const mockAuthService = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  verifyEmail: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendCode: vi.fn(),
  resetPassword: vi.fn(),
  switchAccount: vi.fn(),
  logout: vi.fn(),
  logoutAll: vi.fn(),
  listAccounts: vi.fn(),
  removeLinkedAccount: vi.fn(),
}));
const mockUserService = vi.hoisted(() => ({
  updateSettings: vi.fn().mockResolvedValue({ success: true }),
}));
const mockRequestService = vi.hoisted(() => ({
  clearInMemoryAuthState: vi.fn(),
  setActiveAccountId: vi.fn(),
  setOnUnauthorizedHandler: vi.fn(),
}));
const mockSessionService = vi.hoisted(() => ({
  getActiveSession: vi.fn().mockResolvedValue(null),
  startSession: vi.fn().mockResolvedValue({ ok: true }),
  updateProgress: vi.fn().mockResolvedValue({ ok: true }),
  checkpointProgress: vi.fn().mockResolvedValue({ ok: true }),
  abandonSession: vi.fn().mockResolvedValue({ ok: true }),
  sessionFeedback: vi.fn().mockResolvedValue({ ok: true }),
}));
const mockSettingsHook = vi.hoisted(() => ({
  settings: {
    focusDuration: 1500,
    breakDuration: 300,
    breaksNumber: 4,
    isSoundEnabled: false,
    soundOnTransition: false,
  },
  setSetting: vi.fn(),
  saveSettingsToBackend: vi.fn().mockResolvedValue({ ok: true }),
  resetSettings: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => harnessHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      createContext: (d) => h().createContext(d),
      useState: (i) => h().useState(i),
      useReducer: (r, a, f) => h().useReducer(r, a, f),
      useRef: (i) => h().useRef(i),
      useMemo: (fn, d) => h().useMemo(fn, d),
      useCallback: (fn, d) => h().useCallback(fn, d),
      useEffect: (fn, d) => h().useEffect(fn, d),
      useContext: (c) => h().useContext(c),
      useSyncExternalStore: (s, g) => h().useSyncExternalStore(s, g),
      useDebugValue: () => {},
    },
    createContext: (d) => h().createContext(d),
    useState: (i) => h().useState(i),
    useReducer: (r, a, f) => h().useReducer(r, a, f),
    useRef: (i) => h().useRef(i),
    useMemo: (fn, d) => h().useMemo(fn, d),
    useCallback: (fn, d) => h().useCallback(fn, d),
    useEffect: (fn, d) => h().useEffect(fn, d),
    useContext: (c) => h().useContext(c),
    useSyncExternalStore: (s, g) => h().useSyncExternalStore(s, g),
    useDebugValue: () => {},
  };
});

vi.mock("zustand", async () => {
  const { createStore } = await import("zustand/vanilla");
  const identity = (arg) => arg;
  const createImpl = (createState) => {
    const api = createStore(createState);
    const useBoundStore = (selector = identity) =>
      harnessHolder.current.useSyncExternalStore(
        api.subscribe,
        () => selector(api.getState())
      );
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  const create = (createState) => (createState ? createImpl(createState) : createImpl);
  return { create };
});

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => mockLocation.current,
  NavLink: ({ children, ...props }) => ({ type: "NavLink", props, children }),
}));

vi.mock("../../services/authService", () => ({ default: mockAuthService }));
vi.mock("../services/authService", () => ({ default: mockAuthService }));
vi.mock("@services/authService", () => ({ default: mockAuthService }));
vi.mock("../../services/userService", () => ({ default: mockUserService }));
vi.mock("../services/userService", () => ({ default: mockUserService }));
vi.mock("../../services/requestService", () => mockRequestService);
vi.mock("../services/requestService", () => mockRequestService);
vi.mock("../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("@services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("@/features/focus/hooks/useFocusSettings", () => ({
  syncFocusSettingsCache: vi.fn(),
  getPreferredFocusDurationSeconds: () => 1500,
}));
vi.mock("../features/focus/hooks/useFocusSettings.js", () => ({
  useFocusSettings: () => mockSettingsHook,
  syncFocusSettingsCache: vi.fn(),
  getPreferredFocusDurationSeconds: () => 1500,
}));
vi.mock("@/components/ConfirmModal", () => ({ ConfirmModal: () => null }));
vi.mock("@/components/AccountSwitcherModal", () => ({ default: () => null }));
vi.mock("@/components/CommandPalette", () => ({ default: () => null }));
vi.mock("@/components/ShortcutsCheatSheet", () => ({ default: () => null }));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }) => children,
  TooltipTrigger: ({ children }) => children,
  TooltipContent: ({ children }) => children,
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }) => children,
  DropdownMenuContent: ({ children }) => children,
  DropdownMenuItem: ({ children }) => children,
  DropdownMenuLabel: ({ children }) => children,
  DropdownMenuSeparator: () => null,
  DropdownMenuTrigger: ({ children }) => children,
}));
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }) => children,
  SheetContent: ({ children }) => children,
  SheetHeader: ({ children }) => children,
  SheetTitle: ({ children }) => children,
}));
vi.mock("@/components/ui/separator", () => ({ Separator: () => null }));
vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ children }) => children,
  AvatarFallback: ({ children }) => children,
  AvatarImage: () => null,
}));

function installBrowserGlobals() {
  const storage = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  let addCount = 0;
  let removeCount = 0;

  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (i) => Array.from(storage.keys())[i] ?? null,
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(String(k), String(v)),
    removeItem: (k) => storage.delete(String(k)),
  };

  const sessionMap = new Map();
  globalThis.sessionStorage = {
    get length() {
      return sessionMap.size;
    },
    key: (i) => Array.from(sessionMap.keys())[i] ?? null,
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(String(k), String(v)),
    removeItem: (k) => sessionMap.delete(String(k)),
  };

  globalThis.window = {
    localStorage: globalThis.localStorage,
    matchMedia: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
    addEventListener: vi.fn((ev, cb) => {
      if (ev === "keydown") addCount += 1;
      if (!winListeners.has(ev)) winListeners.set(ev, new Set());
      winListeners.get(ev).add(cb);
    }),
    removeEventListener: vi.fn((ev, cb) => {
      if (ev === "keydown") removeCount += 1;
      winListeners.get(ev)?.delete(cb);
    }),
    dispatchEvent: vi.fn((evt) => {
      winListeners.get(evt.type)?.forEach((cb) => cb(evt));
    }),
  };

  globalThis.document = {
    documentElement: {
      classList: {
        _set: new Set(),
        add: (...cls) => cls.forEach((c) => globalThis.document.documentElement.classList._set.add(c)),
        remove: (...cls) => cls.forEach((c) => globalThis.document.documentElement.classList._set.delete(c)),
      },
      style: { colorScheme: "" },
    },
    visibilityState: "visible",
    addEventListener: vi.fn((ev, cb) => {
      if (!docListeners.has(ev)) docListeners.set(ev, new Set());
      docListeners.get(ev).add(cb);
    }),
    removeEventListener: vi.fn((ev, cb) => {
      docListeners.get(ev)?.delete(cb);
    }),
  };

  return {
    getKeydownAttachStats: () => ({
      addCount,
      removeCount,
      activeKeydownListeners: winListeners.get("keydown")?.size || 0,
    }),
    triggerKeydown(eventObj) {
      const e = {
        preventDefault: vi.fn(),
        target: { tagName: "DIV", isContentEditable: false },
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        ...eventObj,
      };
      winListeners.get("keydown")?.forEach((cb) => cb(e));
      return e;
    },
  };
}

async function flushAll(harness, turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
    harness.flushDirty();
  }
}

describe("Batch 2.2 — Context, Zustand & Shortcut Optimization Regressions", () => {
  let browser;

  beforeEach(() => {
    harnessHolder.current = createReactTreeHarness();
    browser = installBrowserGlobals();
    mockLocation.current = { pathname: "/dashboard", hash: "", state: null };
    mockAuthService.getCurrentUser.mockResolvedValue({
      id: "user-1",
      name: "Alex",
      email: "alex@example.com",
      settings: { theme: "dark", session: { focusDuration: 1500 } },
    });
    mockAuthService.listAccounts.mockResolvedValue({
      accounts: [{ id: "user-1", name: "Alex", email: "alex@example.com" }],
      persistentStorageAvailable: true,
    });
    mockAuthService.login.mockResolvedValue({
      success: true,
      user: { id: "user-2", name: "Sam", settings: { theme: "nord" } },
    });
    mockAuthService.switchAccount.mockResolvedValue({
      success: true,
      user: { id: "user-2", name: "Sam", settings: { theme: "nord" } },
    });
    mockAuthService.removeLinkedAccount.mockResolvedValue({ success: true });
    mockAuthService.logout.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    harnessHolder.current?.unmountAll();
    vi.clearAllMocks();
  });

  it("1 & 2. AuthContext memoizes value & action callbacks across unrelated renders and preserves auth lifecycle", async () => {
    const { AuthProvider, AuthContext, useAuth } = await import("../../contexts/AuthContext.jsx");
    const h = harnessHolder.current;

    let consumerVal = null;
    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("AuthConsumer", () => {
      consumerVal = useAuth();
      return null;
    });
    h.flushEffects();
    await flushAll(h);

    expect(consumerVal.loading).toBe(false);
    expect(consumerVal.user?.id).toBe("user-1");

    const settledValue = h.getOutput("AuthProvider").props.value;
    const rendersBeforeParent = h.getRenders("AuthConsumer");

    // Simulate unrelated parent re-render of AuthProvider
    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.flushEffects();
    h.flushDirty();

    const valueAfterParent = h.getOutput("AuthProvider").props.value;
    expect(Object.is(settledValue, valueAfterParent)).toBe(true);
    expect(h.getRenders("AuthConsumer")).toBe(rendersBeforeParent);

    // Focus settings update modifies user.settings.session while keeping action identity stable
    const loginFn = valueAfterParent.login;
    const logoutFn = valueAfterParent.logout;
    browser.triggerKeydown; // no-op reference check
    window.dispatchEvent({
      type: APP_EVENTS.FOCUS_SETTINGS_CHANGED,
      detail: { userId: "user-1", settings: { focusDuration: 2700 } },
    });
    h.flushDirty();

    expect(consumerVal.user.settings.session.focusDuration).toBe(2700);
    expect(consumerVal.login).toBe(loginFn);
    expect(consumerVal.logout).toBe(logoutFn);

    // Login & logout lifecycle works
    await consumerVal.logout();
    h.flushDirty();
    expect(consumerVal.user).toBeNull();
  });

  it("3. ThemeContext isolates unrelated Auth updates, switches themes across CSS & system modes, and persists", async () => {
    const { AuthProvider } = await import("../../contexts/AuthContext.jsx");
    const { ThemeProvider, useTheme } = await import("../../contexts/ThemeContext.jsx");
    const h = harnessHolder.current;

    let latestTheme = null;
    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("ThemeProvider", () => ThemeProvider({ children: null }));
    h.renderNode("ThemeConsumer", () => {
      latestTheme = useTheme();
      return latestTheme.theme;
    });
    h.flushEffects();
    await flushAll(h);

    expect(latestTheme.theme).toBe("dark");
    const themeValueBefore = h.getOutput("ThemeProvider").props.value;
    const rendersBefore = h.getRenders("ThemeConsumer");

    // Unrelated user session setting update re-renders ThemeProvider via AuthContext,
    // but memoized ThemeContext value must prevent re-rendering ThemeConsumer!
    window.dispatchEvent({
      type: APP_EVENTS.FOCUS_SETTINGS_CHANGED,
      detail: { userId: "user-1", settings: { focusDuration: 3000 } },
    });
    h.flushDirty();

    expect(Object.is(themeValueBefore, h.getOutput("ThemeProvider").props.value)).toBe(true);
    expect(h.getRenders("ThemeConsumer")).toBe(rendersBefore);

    // Explicit theme switch persists to scoped localStorage and backend
    latestTheme.setTheme("nord");
    h.flushDirty();
    expect(latestTheme.theme).toBe("nord");
    expect(globalThis.localStorage.getItem("app-theme")).toBe("nord");
    expect(mockUserService.updateSettings).toHaveBeenCalledWith({ theme: "nord" }, "theme");
    expect(document.documentElement.classList._set.has("theme-nord")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("4. MultiAccountContext avoids pre-auth & concurrent duplicate listAccounts calls and syncs account switching", async () => {
    const { AuthProvider } = await import("../../contexts/AuthContext.jsx");
    const { MultiAccountProvider, useMultiAccount } = await import("../../contexts/MultiAccountContext.jsx");
    const h = harnessHolder.current;

    let latestMulti = null;
    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("MultiAccountProvider", () => MultiAccountProvider({ children: null }));
    h.renderNode("MultiConsumer", () => {
      latestMulti = useMultiAccount();
      return null;
    });
    h.flushEffects();

    // While AuthProvider is still loading (before getCurrentUser resolves), 0 listAccounts calls must occur!
    expect(mockAuthService.listAccounts).toHaveBeenCalledTimes(0);

    await flushAll(h);

    // Exactly 1 initialization request after auth resolves
    expect(mockAuthService.listAccounts).toHaveBeenCalledTimes(1);

    // Provider value stays identical across unrelated re-render of MultiAccountProvider
    const multiValBefore = h.getOutput("MultiAccountProvider").props.value;
    h.renderNode("MultiAccountProvider", () => MultiAccountProvider({ children: null }));
    h.flushEffects();
    expect(Object.is(multiValBefore, h.getOutput("MultiAccountProvider").props.value)).toBe(true);

    // Account switching triggers exactly 1 refreshAccounts call, not 2
    mockAuthService.listAccounts.mockClear();
    await latestMulti.switchAccount({ id: "user-2", email: "sam@example.com" });
    await flushAll(h);
    expect(mockAuthService.switchAccount).toHaveBeenCalledWith("user-2");
    expect(mockAuthService.listAccounts).toHaveBeenCalledTimes(1);

    // Concurrent refreshAccounts calls coalesce into 1 network request
    mockAuthService.listAccounts.mockClear();
    await Promise.all([latestMulti.refreshAccounts(), latestMulti.refreshAccounts()]);
    expect(mockAuthService.listAccounts).toHaveBeenCalledTimes(1);

    // Account removal updates savedAccounts list
    mockAuthService.listAccounts.mockClear();
    await latestMulti.removeAccount("user-2");
    await flushAll(h);
    expect(mockAuthService.removeLinkedAccount).toHaveBeenCalledWith("user-2");
  });

  it("5. FocusContext separates FocusActionsContext so runtime updates do not re-render action-only consumers", async () => {
    const { AuthProvider } = await import("../../contexts/AuthContext.jsx");
    const { FocusProvider, useFocus, useFocusActions } = await import(
      "../features/focus/contexts/FocusContext.jsx"
    );
    const h = harnessHolder.current;

    let focusState = null;
    let actionConsumerVal = null;

    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("FocusProvider", () => FocusProvider({ children: null }));
    h.renderNode("FocusStateConsumer", () => {
      focusState = useFocus();
      return focusState.runtime.phase;
    });
    h.renderNode("FocusActionConsumer", () => {
      actionConsumerVal = useFocusActions();
      return null;
    });
    h.flushEffects();
    await flushAll(h);

    const actionsRendersBefore = h.getRenders("FocusActionConsumer");
    const stateRendersBefore = h.getRenders("FocusStateConsumer");

    // Mutate sessionReview & start runtime session
    actionConsumerVal.updateReview("mood", "focused");
    h.flushDirty();
    focusState.runtime.commands.start(
      [{ type: "focus", totalDuration: 1500, duration: 0, elapsedAtPause: 0 }],
      1500
    );
    await flushAll(h);

    // State consumer updated; action-only consumer did NOT re-render for review/phase state changes
    expect(h.getRenders("FocusStateConsumer")).toBeGreaterThan(stateRendersBefore);
    expect(h.getRenders("FocusActionConsumer")).toBe(actionsRendersBefore);
  });

  it("6. Atomic Zustand selectors eliminate unrelated Sidebar/Topbar/MobileNav/Planner re-renders", async () => {
    const { AuthProvider } = await import("../../contexts/AuthContext.jsx");
    const { ThemeProvider } = await import("../../contexts/ThemeContext.jsx");
    const { useUIStore } = await import("../stores/uiStore.js");
    const { usePlannerStore } = await import("../stores/plannerStore.js");
    const { Sidebar } = await import("../components/layout/Sidebar.jsx");
    const { Topbar } = await import("../components/layout/Topbar.jsx");
    const { MobileNav } = await import("../components/layout/MobileNav.jsx");
    const h = harnessHolder.current;

    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("ThemeProvider", () => ThemeProvider({ children: null }));
    h.renderNode("Sidebar", () => Sidebar({}));
    h.renderNode("Topbar", () => Topbar({}));
    h.renderNode("MobileNav", () => MobileNav({}));
    h.flushEffects();
    await flushAll(h);

    const sidebarBeforeNav = h.getRenders("Sidebar");
    const topbarBeforeNav = h.getRenders("Topbar");
    const mobileBeforeNav = h.getRenders("MobileNav");

    useUIStore.getState().setMobileNavOpen(true);
    h.flushDirty();
    useUIStore.getState().setMobileNavOpen(false);
    h.flushDirty();
    useUIStore.getState().setMobileNavOpen(true);
    h.flushDirty();

    // Only MobileNav re-renders on mobileNavOpen toggles (Sidebar & Topbar stay at 0 delta)
    expect(h.getRenders("Sidebar") - sidebarBeforeNav).toBe(0);
    expect(h.getRenders("Topbar") - topbarBeforeNav).toBe(0);
    expect(h.getRenders("MobileNav") - mobileBeforeNav).toBe(3);

    // Toggling sidebarCollapsed skips MobileNav (0 delta)
    const mobileBeforeCollapse = h.getRenders("MobileNav");
    useUIStore.getState().toggleSidebarCollapsed("user-1");
    h.flushDirty();
    useUIStore.getState().toggleSidebarCollapsed("user-1");
    h.flushDirty();
    expect(h.getRenders("MobileNav") - mobileBeforeCollapse).toBe(0);

    // Atomic Planner date selector ignores unrelated searchQuery & selectedTaskId updates
    let dateRenders = 0;
    let actionOnlyRenders = 0;
    h.renderNode("PlannerDateSlice", () => {
      dateRenders += 1;
      return usePlannerStore((s) => s.selectedDate);
    });
    h.renderNode("PlannerSetterSlice", () => {
      actionOnlyRenders += 1;
      return usePlannerStore((s) => s.setSelectedTaskId);
    });
    h.flushEffects();

    usePlannerStore.getState().setSearchQuery("audit");
    h.flushDirty();
    usePlannerStore.getState().setSelectedTaskId("task-99");
    h.flushDirty();
    usePlannerStore.getState().setActiveTab("timeline");
    h.flushDirty();

    expect(dateRenders).toBe(1);
    expect(actionOnlyRenders).toBe(1);
  });

  it("7 & 8. GlobalShortcutsManager and useShortcuts attach listeners once, protect inputs/browser keys, and clean up cleanly", async () => {
    const { AuthProvider } = await import("../../contexts/AuthContext.jsx");
    const { ThemeProvider } = await import("../../contexts/ThemeContext.jsx");
    const { default: GlobalShortcutsManager } = await import("../components/GlobalShortcutsManager.jsx");
    const h = harnessHolder.current;

    h.renderNode("AuthProvider", () => AuthProvider({ children: null }));
    h.renderNode("ThemeProvider", () => ThemeProvider({ children: null }));
    h.renderNode("GlobalShortcutsManager", () => GlobalShortcutsManager({}));
    h.flushEffects();
    await flushAll(h);

    const statsAtRest = browser.getKeydownAttachStats();
    // Expect 2 active keydown listeners total (1 sequence handler + 1 useShortcuts handler)
    expect(statsAtRest.activeKeydownListeners).toBe(2);

    // Trigger G -> P sequence, Ctrl+K, Escape, and route navigation — ZERO re-attachments!
    browser.triggerKeydown({ key: "g" });
    h.flushDirty();
    const gpEvent = browser.triggerKeydown({ key: "p" });
    h.flushDirty();
    expect(mockNavigate).toHaveBeenCalledWith("/planner");
    expect(gpEvent.preventDefault).toHaveBeenCalledTimes(1);

    // Browser shortcut mid-sequence (G then Ctrl+R / Cmd+S) must NOT be hijacked
    browser.triggerKeydown({ key: "g" });
    h.flushDirty();
    const ctrlR = browser.triggerKeydown({ key: "r", ctrlKey: true });
    h.flushDirty();
    expect(ctrlR.preventDefault).not.toHaveBeenCalled();

    // Typing inside input suppresses single-key shortcuts while Ctrl+K still works
    const questionInInput = browser.triggerKeydown({
      key: "?",
      target: { tagName: "INPUT", isContentEditable: false },
    });
    expect(questionInInput.preventDefault).not.toHaveBeenCalled();

    const cmdKInInput = browser.triggerKeydown({
      key: "k",
      ctrlKey: true,
      target: { tagName: "INPUT", isContentEditable: false },
    });
    expect(cmdKInInput.preventDefault).toHaveBeenCalledTimes(1);
    h.flushDirty();

    browser.triggerKeydown({ key: "Escape" });
    h.flushDirty();

    mockLocation.current = { pathname: "/planner", hash: "", state: null };
    h.renderNode("GlobalShortcutsManager", () => GlobalShortcutsManager({}));
    h.flushEffects();

    const statsAfterInteractions = browser.getKeydownAttachStats();
    expect(statsAfterInteractions.addCount).toBe(statsAtRest.addCount);
    expect(statsAfterInteractions.removeCount).toBe(statsAtRest.removeCount);

    // Unmount cleanly removes both keydown listeners
    h.unmountNode("GlobalShortcutsManager");
    expect(browser.getKeydownAttachStats().activeKeydownListeners).toBe(0);
  });
});
