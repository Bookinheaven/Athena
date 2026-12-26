import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const hookHarness = { current: null };

function useSlot(name, args) {
  const h = hookHarness.current;
  if (!h) {
    if (name === "useState") {
      const val = typeof args[0] === "function" ? args[0]() : args[0];
      return [val, () => {}];
    }
    if (name === "useRef") return { current: args[0] };
    if (name === "useMemo") return args[0]();
    if (name === "useCallback") return args[0];
    return undefined;
  }
  return h[name](...args);
}

vi.mock("react", async () => {
  const actual = await vi.importActual("react");
  const patched = {
    ...actual,
    useState: (init) => useSlot("useState", [init]),
    useEffect: (fn, deps) => useSlot("useEffect", [fn, deps]),
    useCallback: (fn, deps) => useSlot("useCallback", [fn, deps]),
    useMemo: (fn, deps) => useSlot("useMemo", [fn, deps]),
    useRef: (init) => useSlot("useRef", [init]),
  };
  return { ...patched, default: patched };
});

import {
  createDefaultWorkspace,
  loadWorkspaceEnvelopeForUser,
} from "../components/workspace/custom/workspaceSchema.js";
import { useWorkspaceLayout } from "../hooks/useWorkspaceLayout.js";
import { WorkspaceToolbar } from "../components/workspace/custom/WorkspaceToolbar.jsx";
import { COMPONENT_REGISTRY } from "../components/workspace/custom/componentRegistry.js";

function createRunner() {
  const states = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  const pendingEffects = [];
  let cursor = { s: 0, r: 0, c: 0, e: 0 };

  const runner = {
    useState(init) {
      const idx = cursor.s++;
      if (!(idx in states)) {
        states[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (val) => {
        const next = typeof val === "function" ? val(states[idx]) : val;
        states[idx] = next;
      };
      return [states[idx], setState];
    },
    useRef(init) {
      const idx = cursor.r++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useCallback(fn, deps) {
      const idx = cursor.c++;
      const prev = callbacks[idx];
      const changed =
        !prev || !deps || !prev.deps || deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useMemo(fn) {
      return fn();
    },
    useEffect(fn, deps) {
      const idx = cursor.e++;
      const prev = effects[idx];
      const changed =
        !prev || !deps || !prev.deps || deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        pendingEffects.push({ idx, fn, deps, cleanup: prev?.cleanup });
      }
    },
    render(hookArgs) {
      cursor = { s: 0, r: 0, c: 0, e: 0 };
      pendingEffects.length = 0;
      const runHook = useWorkspaceLayout;
      const result = runHook(hookArgs);
      for (const eff of [...pendingEffects]) {
        if (typeof eff.cleanup === "function") eff.cleanup();
        const nextCleanup = eff.fn();
        effects[eff.idx] = { deps: eff.deps, cleanup: nextCleanup };
      }
      return result;
    },
    unmount() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
    },
  };
  return runner;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(count = 6) {
  for (let i = 0; i < count; i++) {
    await Promise.resolve();
  }
}

describe("CW-3 — Frontend Workspace Persistence, Sync & Conflict Handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    hookHarness.current = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("uploads an existing local v4 workspace when remote revision is 0 and preserves CW-2 clock theme", async () => {
    const localWs = createDefaultWorkspace();
    localWs.instances.find((i) => i.type === "timer").config.clockTheme = "segmented";
    globalThis.localStorage.setItem("focus_custom_workspace_v4_alice", JSON.stringify(localWs));

    const service = {
      getWorkspace: vi.fn().mockResolvedValue({ success: true, workspace: null, revision: 0, updatedAt: null }),
      saveWorkspace: vi.fn().mockImplementation(async (_k, { expectedRevision, workspace }) => ({
        success: true,
        revision: expectedRevision + 1,
        workspace,
        updatedAt: "2026-12-21T10:00:00.000Z",
      })),
      resetWorkspace: vi.fn(),
    };

    const runner = createRunner();
    hookHarness.current = runner;
    const args = { userId: "alice", service, enableRemoteSync: true, remoteDebounceMs: 200 };

    runner.render(args);
    await flushMicrotasks();
    const state = runner.render(args);

    expect(service.getWorkspace).toHaveBeenCalledWith("focus_custom");
    expect(service.saveWorkspace).toHaveBeenCalledTimes(1);
    expect(service.saveWorkspace.mock.calls[0][1].expectedRevision).toBe(0);
    expect(
      service.saveWorkspace.mock.calls[0][1].workspace.instances.find((i) => i.type === "timer")
        .config.clockTheme
    ).toBe("segmented");
    expect(state.revision).toBe(1);
    expect(state.dirty).toBe(false);
    expect(state.syncStatus).toBe("saved");

    const storedEnvelope = JSON.parse(
      globalThis.localStorage.getItem("focus_custom_workspace_v4_alice")
    );
    expect(storedEnvelope).toMatchObject({
      revision: 1,
      dirty: false,
      updatedAt: "2026-12-21T10:00:00.000Z",
    });
    expect(storedEnvelope.workspace.instances.find((i) => i.type === "timer").config.clockTheme).toBe(
      "segmented"
    );
    runner.unmount();
  });

  it("coalesces rapid commits and flushes edits made during an in-flight save using the new revision", async () => {
    const d1 = deferred();
    const service = {
      getWorkspace: vi.fn().mockResolvedValue({ success: true, workspace: null, revision: 0, updatedAt: null }),
      saveWorkspace: vi
        .fn()
        .mockImplementationOnce(() => d1.promise)
        .mockImplementationOnce(async (_k, { expectedRevision, workspace }) => ({
          success: true,
          revision: expectedRevision + 1,
          workspace,
          updatedAt: "2026-12-21T10:05:00.000Z",
        })),
      resetWorkspace: vi.fn(),
    };

    const runner = createRunner();
    hookHarness.current = runner;
    const args = { userId: "bob", service, enableRemoteSync: true, remoteDebounceMs: 200 };

    runner.render(args);
    await flushMicrotasks();

    const ws1 = createDefaultWorkspace();
    ws1.instances.find((i) => i.type === "timer").config.clockTheme = "digital";
    const ws2 = createDefaultWorkspace();
    ws2.instances.find((i) => i.type === "timer").config.clockTheme = "minimal";

    let hook = runner.render(args);
    hook.commitWorkspaceNow(ws1);
    hook.commitWorkspaceNow(ws2);
    expect(service.saveWorkspace).toHaveBeenCalledTimes(0);

    // Debounce fires once with ws2
    vi.advanceTimersByTime(250);
    await flushMicrotasks();
    expect(service.saveWorkspace).toHaveBeenCalledTimes(1);
    expect(
      service.saveWorkspace.mock.calls[0][1].workspace.instances.find((i) => i.type === "timer")
        .config.clockTheme
    ).toBe("minimal");

    // Edit while save #1 is in flight
    const ws3 = createDefaultWorkspace();
    ws3.instances.find((i) => i.type === "timer").config.clockTheme = "segmented";
    hook = runner.render(args);
    hook.commitWorkspaceNow(ws3);

    // Complete save #1 -> automatically queues save #2 with expectedRevision: 1
    d1.resolve({
      success: true,
      revision: 1,
      workspace: ws2,
      updatedAt: "2026-12-21T10:04:00.000Z",
    });
    await flushMicrotasks(10);

    expect(service.saveWorkspace).toHaveBeenCalledTimes(2);
    expect(service.saveWorkspace.mock.calls[1][1].expectedRevision).toBe(1);
    expect(
      service.saveWorkspace.mock.calls[1][1].workspace.instances.find((i) => i.type === "timer")
        .config.clockTheme
    ).toBe("segmented");

    hook = runner.render(args);
    expect(hook.revision).toBe(2);
    expect(hook.dirty).toBe(false);
    expect(hook.syncStatus).toBe("saved");
    runner.unmount();
  });

  it("handles offline failures cleanly, preserves dirty local cache, and recovers on retrySync", async () => {
    const netErr = Object.assign(new Error("Offline"), { isNetworkError: true });
    const remoteWs = createDefaultWorkspace();
    const service = {
      getWorkspace: vi.fn().mockRejectedValue(netErr),
      saveWorkspace: vi
        .fn()
        .mockRejectedValueOnce(netErr)
        .mockImplementationOnce(async (_k, { expectedRevision, workspace }) => ({
          success: true,
          revision: expectedRevision + 1,
          workspace,
          updatedAt: "2026-12-21T11:00:00.000Z",
        })),
      resetWorkspace: vi.fn(),
    };

    const runner = createRunner();
    hookHarness.current = runner;
    const args = { userId: "offline-user", service, enableRemoteSync: true, remoteDebounceMs: 100 };

    runner.render(args);
    await flushMicrotasks();
    let hook = runner.render(args);
    expect(hook.syncStatus).toBe("offline");

    const edited = structuredClone(remoteWs);
    edited.instances.find((i) => i.type === "timer").config.clockTheme = "digital";
    hook.commitWorkspaceNow(edited);
    vi.advanceTimersByTime(150);
    await flushMicrotasks();

    hook = runner.render(args);
    expect(hook.syncStatus).toBe("offline");
    expect(hook.dirty).toBe(true);
    expect(loadWorkspaceEnvelopeForUser("offline-user").envelope.dirty).toBe(true);

    // Retry succeeds and clears dirty flag
    await hook.retrySync();
    hook = runner.render(args);
    expect(hook.syncStatus).toBe("saved");
    expect(hook.dirty).toBe(false);
    expect(hook.revision).toBe(1);
    runner.unmount();
  });

  it("pauses auto-writes on 409 conflict and resolves cleanly via Load Remote or Keep Local", async () => {
    const remoteWs = createDefaultWorkspace();
    remoteWs.instances.find((i) => i.type === "timer").config.clockTheme = "minimal";
    const localWs = createDefaultWorkspace();
    localWs.instances.find((i) => i.type === "timer").config.clockTheme = "digital";

    const conflictErr = Object.assign(new Error("Conflict"), {
      status: 409,
      code: "WORKSPACE_REVISION_CONFLICT",
      data: { revision: 5, workspace: remoteWs, updatedAt: "2026-12-21T12:00:00.000Z" },
    });

    const service = {
      getWorkspace: vi.fn().mockResolvedValue({
        success: true,
        revision: 3,
        workspace: createDefaultWorkspace(),
        updatedAt: "2026-12-21T11:50:00.000Z",
      }),
      saveWorkspace: vi
        .fn()
        .mockRejectedValueOnce(conflictErr)
        .mockImplementationOnce(async (_k, { expectedRevision, workspace }) => ({
          success: true,
          revision: expectedRevision + 1,
          workspace,
          updatedAt: "2026-12-21T12:01:00.000Z",
        })),
      resetWorkspace: vi.fn(),
    };

    const runner = createRunner();
    hookHarness.current = runner;
    const args = { userId: "conflict-user", service, enableRemoteSync: true, remoteDebounceMs: 100 };

    runner.render(args);
    await flushMicrotasks();
    let hook = runner.render(args);
    hook.commitWorkspaceNow(localWs, { syncImmediately: true });
    await flushMicrotasks();

    hook = runner.render(args);
    expect(hook.syncStatus).toBe("conflict");
    expect(hook.conflict.serverRevision).toBe(5);
    expect(hook.dirty).toBe(true);

    // Additional edits while in conflict do NOT auto-loop PUT requests
    hook.commitWorkspaceNow(localWs);
    vi.advanceTimersByTime(500);
    await flushMicrotasks();
    expect(service.saveWorkspace).toHaveBeenCalledTimes(1);

    // Keep local submits explicitly against latest server revision (5 -> 6)
    await hook.resolveConflictKeepLocal();
    hook = runner.render(args);
    expect(service.saveWorkspace.mock.calls[1][1].expectedRevision).toBe(5);
    expect(hook.revision).toBe(6);
    expect(hook.conflict).toBeNull();
    expect(hook.syncStatus).toBe("saved");
    runner.unmount();
  });

  it("discards stale GET responses after switching authenticated accounts", async () => {
    const dAlice = deferred();
    const aliceRemote = createDefaultWorkspace();
    aliceRemote.instances.find((i) => i.type === "timer").config.clockTheme = "digital";
    const bobRemote = createDefaultWorkspace();
    bobRemote.instances.find((i) => i.type === "timer").config.clockTheme = "segmented";

    const service = {
      getWorkspace: vi
        .fn()
        .mockImplementationOnce(() => dAlice.promise)
        .mockResolvedValueOnce({ success: true, revision: 2, workspace: bobRemote }),
      saveWorkspace: vi.fn(),
      resetWorkspace: vi.fn(),
    };

    const runner = createRunner();
    hookHarness.current = runner;

    runner.render({ userId: "alice", service, enableRemoteSync: true });
    runner.render({ userId: "bob", service, enableRemoteSync: true });
    await flushMicrotasks();

    // Now Alice's stale response arrives AFTER switching to Bob
    dAlice.resolve({ success: true, revision: 9, workspace: aliceRemote });
    await flushMicrotasks();

    const hook = runner.render({ userId: "bob", service, enableRemoteSync: true });
    expect(hook.revision).toBe(2);
    expect(hook.workspace.instances.find((i) => i.type === "timer").config.clockTheme).toBe(
      "segmented"
    );
    runner.unmount();
  });

  it("renders WorkspaceToolbar sync states clearly", () => {
    const htmlOffline = renderToStaticMarkup(
      <WorkspaceToolbar isEditMode={true} setIsEditMode={vi.fn()} saveStatus="offline" onRetrySync={vi.fn()} />
    );
    expect(htmlOffline).toContain("Offline");
    expect(htmlOffline).toContain("Retry");

    const htmlConflict = renderToStaticMarkup(
      <WorkspaceToolbar isEditMode={false} setIsEditMode={vi.fn()} saveStatus="conflict" onOpenConflict={vi.fn()} />
    );
    expect(htmlConflict).toContain("Sync conflict");
    expect(htmlConflict).toContain("Resolve");

    const htmlSaved = renderToStaticMarkup(
      <WorkspaceToolbar isEditMode={true} setIsEditMode={vi.fn()} saveStatus="saved" />
    );
    expect(htmlSaved).toContain("Layout saved");
  });

  it("keeps backend contract component types & maxInstances aligned with frontend componentRegistry", async () => {
    const { WORKSPACE_COMPONENT_SPECS } = await import(
      "../../../../../backend/config/workspaceContract.js"
    );
    const frontendTypes = Object.keys(COMPONENT_REGISTRY).sort();
    const backendTypes = Object.keys(WORKSPACE_COMPONENT_SPECS).sort();
    expect(backendTypes).toEqual(frontendTypes);

    for (const type of frontendTypes) {
      expect(WORKSPACE_COMPONENT_SPECS[type].maxInstances).toBe(
        COMPONENT_REGISTRY[type].maxInstances
      );
      expect(WORKSPACE_COMPONENT_SPECS[type].limits).toEqual(
        COMPONENT_REGISTRY[type].limits
      );
    }
  });
});
