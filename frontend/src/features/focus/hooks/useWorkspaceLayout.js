import { useState, useEffect, useCallback, useRef } from "react";
import userService from "@services/userService";
import { registerTransientCacheCleaner } from "@services/userStateService";
import {
  WORKSPACE_KEY_FOCUS_CUSTOM,
  createDefaultWorkspace,
  createWorkspaceEnvelope,
  getWorkspaceStorageKeys,
  loadWorkspaceEnvelopeForUser,
  sanitizeWorkspace,
} from "../components/workspace/custom/workspaceSchema.js";

const DEFAULT_REMOTE_DEBOUNCE_MS = 600;
const DEFAULT_LOCAL_DEBOUNCE_MS = 250;

function isOfflineError(err) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (!err) return false;
  if (err.isNetworkError || err.isTimeout) return true;
  if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504) return true;
  if (err.status === undefined && /fetch|network|offline|connect|timed out/i.test(String(err.message || ""))) {
    return true;
  }
  return false;
}

function isConflictError(err) {
  return err?.status === 409 && err?.code === "WORKSPACE_REVISION_CONFLICT";
}

function isStaleWorkspaceSource(source) {
  return source === "local_v4" || source === "migrated_v3" || source === "migrated_v3_in_v4";
}

/**
 * Account-scoped workspace layout persistence & sync hook.
 * - Reads user-scoped localStorage envelope immediately for zero-flash rendering
 * - Hydrates authoritatively from PostgreSQL (`GET /api/user/workspaces/:workspaceKey`)
 * - Debounces & coalesces remote writes via a single in-flight writer per workspace
 * - Preserves offline dirty state and pauses auto-writes on 409 revision conflicts
 * - Discards stale async responses across account switches and unmounts
 */
export function useWorkspaceLayout({
  userId,
  workspaceKey = WORKSPACE_KEY_FOCUS_CUSTOM,
  localDebounceMs = DEFAULT_LOCAL_DEBOUNCE_MS,
  remoteDebounceMs = DEFAULT_REMOTE_DEBOUNCE_MS,
  service = userService,
  enableRemoteSync = Boolean(userId),
} = {}) {
  const storageKey = getWorkspaceStorageKeys(userId).v4Key;
  const initialLoadRef = useRef(null);
  if (!initialLoadRef.current || initialLoadRef.current.storageKey !== storageKey) {
    const loaded = loadWorkspaceEnvelopeForUser(userId);
    initialLoadRef.current = { storageKey, ...loaded };
  }

  const [workspace, setWorkspaceState] = useState(
    () => initialLoadRef.current.envelope.workspace
  );
  const [revision, setRevision] = useState(
    () => initialLoadRef.current.envelope.revision
  );
  const [dirty, setDirty] = useState(
    () => initialLoadRef.current.envelope.dirty
  );
  const [syncStatus, setSyncStatus] = useState(() =>
    enableRemoteSync ? "loading" : "idle"
  );
  const [syncError, setSyncError] = useState("");
  const [conflict, setConflict] = useState(null);

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const updatedAtRef = useRef(initialLoadRef.current.envelope.updatedAt);
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;

  const activeUserIdRef = useRef(userId);
  const activeStorageKeyRef = useRef(storageKey);
  const sessionGenRef = useRef(0);
  const hydratedGenRef = useRef(-1);

  const localDebounceTimerRef = useRef(null);
  const remoteDebounceTimerRef = useRef(null);
  const pendingLocalWorkspaceRef = useRef(null);
  const inFlightRef = useRef(false);
  const queuedSaveRef = useRef(false);
  const mountedRef = useRef(true);

  const writeLocalEnvelope = useCallback(
    (nextWorkspace, { rev = revisionRef.current, isDirty = dirtyRef.current, updatedAt = updatedAtRef.current, targetKey = activeStorageKeyRef.current } = {}) => {
      try {
        if (typeof localStorage === "undefined") return true;
        const envelope = createWorkspaceEnvelope({
          workspace: nextWorkspace,
          revision: rev,
          dirty: isDirty,
          updatedAt,
        });
        localStorage.setItem(targetKey, JSON.stringify(envelope));
        return true;
      } catch (err) {
        console.error("Failed to save custom workspace:", err);
        return false;
      }
    },
    []
  );

  const clearTimers = useCallback(() => {
    if (localDebounceTimerRef.current !== null) {
      clearTimeout(localDebounceTimerRef.current);
      localDebounceTimerRef.current = null;
    }
    if (remoteDebounceTimerRef.current !== null) {
      clearTimeout(remoteDebounceTimerRef.current);
      remoteDebounceTimerRef.current = null;
    }
  }, []);

  const isCurrentSession = useCallback(
    (gen, reqUserId) =>
      mountedRef.current &&
      sessionGenRef.current === gen &&
      (activeUserIdRef.current || null) === (reqUserId || null),
    []
  );

  const flushRemoteSave = useCallback(
    async ({ overrideExpectedRevision = null, force = false } = {}) => {
      if (!enableRemoteSync || !activeUserIdRef.current) return { skipped: true };
      if (!force && conflictRef.current) return { blockedByConflict: true };
      if (inFlightRef.current) {
        queuedSaveRef.current = true;
        return { queued: true };
      }

      if (remoteDebounceTimerRef.current !== null) {
        clearTimeout(remoteDebounceTimerRef.current);
        remoteDebounceTimerRef.current = null;
      }

      const gen = sessionGenRef.current;
      const reqUserId = activeUserIdRef.current;
      const targetKey = activeStorageKeyRef.current;
      const snapshotWorkspace = workspaceRef.current;
      const expectedRevision =
        typeof overrideExpectedRevision === "number"
          ? overrideExpectedRevision
          : revisionRef.current;

      inFlightRef.current = true;
      queuedSaveRef.current = false;
      if (isCurrentSession(gen, reqUserId)) {
        setSyncStatus("saving");
        setSyncError("");
      }

      try {
        const res = await service.saveWorkspace(workspaceKey, {
          expectedRevision,
          workspace: snapshotWorkspace,
        });

        if (!isCurrentSession(gen, reqUserId)) {
          return { stale: true };
        }

        const newRevision = Number.isInteger(res?.revision)
          ? res.revision
          : expectedRevision + 1;
        const newUpdatedAt = res?.updatedAt || new Date().toISOString();
        const serverWorkspace = res?.workspace
          ? sanitizeWorkspace(res.workspace)
          : snapshotWorkspace;

        revisionRef.current = newRevision;
        updatedAtRef.current = newUpdatedAt;
        setRevision(newRevision);

        const editedDuringFlight =
          queuedSaveRef.current || workspaceRef.current !== snapshotWorkspace;

        if (editedDuringFlight) {
          queuedSaveRef.current = true;
          dirtyRef.current = true;
          setDirty(true);
          writeLocalEnvelope(workspaceRef.current, {
            rev: newRevision,
            isDirty: true,
            updatedAt: newUpdatedAt,
            targetKey,
          });
        } else {
          dirtyRef.current = false;
          setDirty(false);
          conflictRef.current = null;
          setConflict(null);
          workspaceRef.current = serverWorkspace;
          setWorkspaceState(serverWorkspace);
          writeLocalEnvelope(serverWorkspace, {
            rev: newRevision,
            isDirty: false,
            updatedAt: newUpdatedAt,
            targetKey,
          });
          setSyncStatus("saved");
          setSyncError("");
        }

        return { ok: true, revision: newRevision, editedDuringFlight };
      } catch (err) {
        if (!isCurrentSession(gen, reqUserId)) {
          return { stale: true };
        }

        queuedSaveRef.current = false;

        if (isConflictError(err)) {
          const conflictPayload = {
            serverRevision: Number.isInteger(err?.data?.revision)
              ? err.data.revision
              : expectedRevision + 1,
            serverWorkspace: err?.data?.workspace
              ? sanitizeWorkspace(err.data.workspace)
              : null,
            serverUpdatedAt: err?.data?.updatedAt || null,
          };
          conflictRef.current = conflictPayload;
          setConflict(conflictPayload);
          dirtyRef.current = true;
          setDirty(true);
          writeLocalEnvelope(workspaceRef.current, {
            rev: revisionRef.current,
            isDirty: true,
            updatedAt: updatedAtRef.current,
            targetKey,
          });
          setSyncStatus("conflict");
          setSyncError(
            err?.message || "Workspace was updated on another device."
          );
          return { ok: false, conflict: true };
        }

        dirtyRef.current = true;
        setDirty(true);
        writeLocalEnvelope(workspaceRef.current, {
          rev: revisionRef.current,
          isDirty: true,
          updatedAt: updatedAtRef.current,
          targetKey,
        });

        if (isOfflineError(err)) {
          setSyncStatus("offline");
          setSyncError("Offline — changes saved locally.");
        } else {
          setSyncStatus("error");
          setSyncError(err?.message || "Could not sync workspace.");
        }
        return { ok: false, error: err };
      } finally {
        inFlightRef.current = false;
        if (
          isCurrentSession(gen, reqUserId) &&
          queuedSaveRef.current &&
          !conflictRef.current
        ) {
          queuedSaveRef.current = false;
          void flushRemoteSave();
        }
      }
    },
    [enableRemoteSync, isCurrentSession, service, workspaceKey, writeLocalEnvelope]
  );

  const scheduleRemoteSave = useCallback(() => {
    if (!enableRemoteSync || !activeUserIdRef.current) return;
    if (conflictRef.current) return;

    if (inFlightRef.current) {
      queuedSaveRef.current = true;
      return;
    }

    if (remoteDebounceTimerRef.current !== null) {
      clearTimeout(remoteDebounceTimerRef.current);
    }
    remoteDebounceTimerRef.current = setTimeout(() => {
      remoteDebounceTimerRef.current = null;
      void flushRemoteSave();
    }, remoteDebounceMs);
  }, [enableRemoteSync, flushRemoteSave, remoteDebounceMs]);

  const hydrateFromServer = useCallback(
    async ({ source = "default" } = {}) => {
      if (!enableRemoteSync || !activeUserIdRef.current) {
        setSyncStatus("idle");
        return;
      }

      const gen = sessionGenRef.current;
      const reqUserId = activeUserIdRef.current;
      const targetKey = activeStorageKeyRef.current;
      const localRev = revisionRef.current;
      const localDirty = dirtyRef.current;
      const hasLocalToUpload = localDirty || isStaleWorkspaceSource(source);

      setSyncStatus("loading");
      setSyncError("");

      try {
        const res = await service.getWorkspace(workspaceKey);
        if (!isCurrentSession(gen, reqUserId)) return;

        hydratedGenRef.current = gen;
        const remoteRev = Number.isInteger(res?.revision) ? res.revision : 0;
        const remoteWorkspace = res?.workspace
          ? sanitizeWorkspace(res.workspace)
          : null;
        const remoteUpdatedAt = res?.updatedAt || null;

        if (remoteRev === 0 || !remoteWorkspace) {
          if (hasLocalToUpload) {
            // Upload existing local v4/migrated v3 workspace with expectedRevision: 0
            dirtyRef.current = true;
            setDirty(true);
            writeLocalEnvelope(workspaceRef.current, {
              rev: 0,
              isDirty: true,
              updatedAt: updatedAtRef.current,
              targetKey,
            });
            await flushRemoteSave({ overrideExpectedRevision: 0, force: true });
          } else {
            revisionRef.current = 0;
            dirtyRef.current = false;
            updatedAtRef.current = null;
            setRevision(0);
            setDirty(false);
            setSyncStatus("saved");
            setSyncError("");
          }
          return;
        }

        // Server has a persisted workspace (remoteRev > 0)
        if (!localDirty) {
          workspaceRef.current = remoteWorkspace;
          revisionRef.current = remoteRev;
          dirtyRef.current = false;
          updatedAtRef.current = remoteUpdatedAt;
          conflictRef.current = null;
          setWorkspaceState(remoteWorkspace);
          setRevision(remoteRev);
          setDirty(false);
          setConflict(null);
          writeLocalEnvelope(remoteWorkspace, {
            rev: remoteRev,
            isDirty: false,
            updatedAt: remoteUpdatedAt,
            targetKey,
          });
          setSyncStatus("saved");
          setSyncError("");
          return;
        }

        // Local has unsynchronized edits
        if (localRev === remoteRev) {
          // Local edits were made cleanly on top of the latest server revision -> push them
          await flushRemoteSave({ overrideExpectedRevision: remoteRev, force: true });
          return;
        }

        // Diverged revision -> pause auto-writes and prompt explicit resolution
        const conflictPayload = {
          serverRevision: remoteRev,
          serverWorkspace: remoteWorkspace,
          serverUpdatedAt: remoteUpdatedAt,
        };
        conflictRef.current = conflictPayload;
        setConflict(conflictPayload);
        setSyncStatus("conflict");
        setSyncError("Workspace was modified on another device or tab.");
      } catch (err) {
        if (!isCurrentSession(gen, reqUserId)) return;
        hydratedGenRef.current = gen;
        if (isOfflineError(err)) {
          setSyncStatus("offline");
          setSyncError("Offline — using cached workspace.");
        } else {
          setSyncStatus("error");
          setSyncError(err?.message || "Failed to load synced workspace.");
        }
      }
    },
    [enableRemoteSync, flushRemoteSave, isCurrentSession, service, workspaceKey, writeLocalEnvelope]
  );

  // Register transient in-memory cleaner on logout (preserves user-scoped localStorage cache)
  useEffect(() => {
    return registerTransientCacheCleaner(() => {
      sessionGenRef.current += 1;
      clearTimers();
      pendingLocalWorkspaceRef.current = null;
      queuedSaveRef.current = false;
      inFlightRef.current = false;
      conflictRef.current = null;
      dirtyRef.current = false;
      revisionRef.current = 0;
      updatedAtRef.current = null;
      if (mountedRef.current) {
        setConflict(null);
        setDirty(false);
        setRevision(0);
        setSyncError("");
        setSyncStatus("idle");
      }
    });
  }, [clearTimers]);

  // Initial mount hydration & clean reload whenever authenticated user changes
  useEffect(() => {
    const userChanged = activeStorageKeyRef.current !== storageKey;
    if (userChanged) {
      sessionGenRef.current += 1;
      clearTimers();
      pendingLocalWorkspaceRef.current = null;
      queuedSaveRef.current = false;
      inFlightRef.current = false;

      activeUserIdRef.current = userId;
      activeStorageKeyRef.current = storageKey;

      const { envelope, source } = loadWorkspaceEnvelopeForUser(userId);
      workspaceRef.current = envelope.workspace;
      revisionRef.current = envelope.revision;
      dirtyRef.current = envelope.dirty;
      updatedAtRef.current = envelope.updatedAt;
      conflictRef.current = null;

      setWorkspaceState(envelope.workspace);
      setRevision(envelope.revision);
      setDirty(envelope.dirty);
      setConflict(null);
      setSyncError("");
      void hydrateFromServer({ source });
      return;
    }

    if (hydratedGenRef.current !== sessionGenRef.current) {
      hydratedGenRef.current = sessionGenRef.current;
      void hydrateFromServer({ source: initialLoadRef.current?.source || "default" });
    }
  }, [storageKey, userId, clearTimers, hydrateFromServer]);

  // Retry unsynced dirty edits automatically when browser comes back online
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
      return undefined;
    }
    const handleOnline = () => {
      if (enableRemoteSync && dirtyRef.current && !conflictRef.current && !inFlightRef.current) {
        void flushRemoteSave();
      }
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [enableRemoteSync, flushRemoteSave]);

  // Flush pending local cache writes cleanly on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionGenRef.current += 1;
      clearTimers();
      if (pendingLocalWorkspaceRef.current) {
        const latest = pendingLocalWorkspaceRef.current;
        pendingLocalWorkspaceRef.current = null;
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem(
              activeStorageKeyRef.current,
              JSON.stringify(
                createWorkspaceEnvelope({
                  workspace: latest,
                  revision: revisionRef.current,
                  dirty: true,
                  updatedAt: updatedAtRef.current,
                })
              )
            );
          }
        } catch {
          // ignore storage failure on unmount
        }
      }
    };
  }, [clearTimers]);

  const commitWorkspaceNow = useCallback(
    (nextWorkspace, { announceSaved = false, syncImmediately = false } = {}) => {
      if (localDebounceTimerRef.current !== null) {
        clearTimeout(localDebounceTimerRef.current);
        localDebounceTimerRef.current = null;
      }
      pendingLocalWorkspaceRef.current = null;

      workspaceRef.current = nextWorkspace;
      dirtyRef.current = true;
      setWorkspaceState(nextWorkspace);
      setDirty(true);

      const wroteLocal = writeLocalEnvelope(nextWorkspace, {
        rev: revisionRef.current,
        isDirty: true,
        updatedAt: updatedAtRef.current,
      });

      if (!wroteLocal) {
        setSyncStatus("error");
        setSyncError("Could not save workspace layout locally.");
        return false;
      }

      if (!enableRemoteSync || !activeUserIdRef.current) {
        if (announceSaved) setSyncStatus("saved");
        return true;
      }

      if (conflictRef.current) {
        setSyncStatus("conflict");
        return true;
      }

      if (syncImmediately) {
        void flushRemoteSave();
      } else {
        scheduleRemoteSave();
      }
      return true;
    },
    [enableRemoteSync, flushRemoteSave, scheduleRemoteSave, writeLocalEnvelope]
  );

  const scheduleWorkspaceCommit = useCallback(
    (nextWorkspace) => {
      workspaceRef.current = nextWorkspace;
      dirtyRef.current = true;
      setWorkspaceState(nextWorkspace);
      setDirty(true);
      pendingLocalWorkspaceRef.current = nextWorkspace;

      if (localDebounceTimerRef.current !== null) {
        clearTimeout(localDebounceTimerRef.current);
      }
      localDebounceTimerRef.current = setTimeout(() => {
        localDebounceTimerRef.current = null;
        const toSave = pendingLocalWorkspaceRef.current;
        pendingLocalWorkspaceRef.current = null;
        if (!toSave) return;
        const wroteLocal = writeLocalEnvelope(toSave, {
          rev: revisionRef.current,
          isDirty: true,
          updatedAt: updatedAtRef.current,
        });
        if (!wroteLocal) {
          setSyncStatus("error");
          setSyncError("Could not save workspace layout locally.");
          return;
        }
        if (enableRemoteSync && activeUserIdRef.current && !conflictRef.current) {
          scheduleRemoteSave();
        }
      }, localDebounceMs);
    },
    [enableRemoteSync, localDebounceMs, scheduleRemoteSave, writeLocalEnvelope]
  );

  const retrySync = useCallback(async () => {
    if (!enableRemoteSync || !activeUserIdRef.current) return { skipped: true };
    if (conflictRef.current) return { blockedByConflict: true };
    if (dirtyRef.current) {
      return flushRemoteSave();
    }
    await hydrateFromServer({ source: "envelope" });
    return { ok: true };
  }, [enableRemoteSync, flushRemoteSave, hydrateFromServer]);

  const resolveConflictUseRemote = useCallback(async () => {
    const gen = sessionGenRef.current;
    const reqUserId = activeUserIdRef.current;
    const targetKey = activeStorageKeyRef.current;

    let remoteData = conflictRef.current
      ? {
          revision: conflictRef.current.serverRevision,
          workspace: conflictRef.current.serverWorkspace,
          updatedAt: conflictRef.current.serverUpdatedAt,
        }
      : null;

    if (enableRemoteSync && reqUserId) {
      setSyncStatus("loading");
      try {
        const fresh = await service.getWorkspace(workspaceKey);
        if (!isCurrentSession(gen, reqUserId)) return { stale: true };
        if (fresh?.workspace) {
          remoteData = {
            revision: fresh.revision,
            workspace: sanitizeWorkspace(fresh.workspace),
            updatedAt: fresh.updatedAt || null,
          };
        }
      } catch (err) {
        if (!isCurrentSession(gen, reqUserId)) return { stale: true };
        if (!remoteData?.workspace) {
          setSyncStatus("error");
          setSyncError(err?.message || "Failed to load latest remote workspace.");
          return { ok: false, error: err };
        }
      }
    }

    if (!remoteData?.workspace) {
      return { ok: false };
    }

    clearTimers();
    pendingLocalWorkspaceRef.current = null;
    queuedSaveRef.current = false;

    workspaceRef.current = remoteData.workspace;
    revisionRef.current = remoteData.revision;
    dirtyRef.current = false;
    updatedAtRef.current = remoteData.updatedAt;
    conflictRef.current = null;

    setWorkspaceState(remoteData.workspace);
    setRevision(remoteData.revision);
    setDirty(false);
    setConflict(null);
    setSyncError("");
    setSyncStatus("saved");
    writeLocalEnvelope(remoteData.workspace, {
      rev: remoteData.revision,
      isDirty: false,
      updatedAt: remoteData.updatedAt,
      targetKey,
    });
    return { ok: true, workspace: remoteData.workspace, revision: remoteData.revision };
  }, [clearTimers, enableRemoteSync, isCurrentSession, service, workspaceKey, writeLocalEnvelope]);

  const resolveConflictKeepLocal = useCallback(async () => {
    const serverRevision = conflictRef.current?.serverRevision;
    if (typeof serverRevision !== "number") {
      return flushRemoteSave({ force: true });
    }
    return flushRemoteSave({ overrideExpectedRevision: serverRevision, force: true });
  }, [flushRemoteSave]);

  const resetLayout = useCallback(async () => {
    clearTimers();
    pendingLocalWorkspaceRef.current = null;
    queuedSaveRef.current = false;

    const defaults = createDefaultWorkspace();
    const gen = sessionGenRef.current;
    const reqUserId = activeUserIdRef.current;
    const targetKey = activeStorageKeyRef.current;

    if (!enableRemoteSync || !reqUserId) {
      workspaceRef.current = defaults;
      dirtyRef.current = true;
      setWorkspaceState(defaults);
      setDirty(true);
      writeLocalEnvelope(defaults, { rev: revisionRef.current, isDirty: true, targetKey });
      setSyncStatus("saved");
      return { ok: true, workspace: defaults, revision: revisionRef.current };
    }

    if (inFlightRef.current) {
      workspaceRef.current = defaults;
      dirtyRef.current = true;
      setWorkspaceState(defaults);
      setDirty(true);
      queuedSaveRef.current = true;
      writeLocalEnvelope(defaults, { rev: revisionRef.current, isDirty: true, targetKey });
      return { queued: true, workspace: defaults };
    }

    const expectedRevision = revisionRef.current;
    inFlightRef.current = true;
    setSyncStatus("saving");
    setSyncError("");

    try {
      const res = await service.resetWorkspace(workspaceKey, { expectedRevision });
      if (!isCurrentSession(gen, reqUserId)) return { stale: true };

      const nextRev = Number.isInteger(res?.revision) ? res.revision : expectedRevision + 1;
      const nextWorkspace = res?.workspace ? sanitizeWorkspace(res.workspace) : defaults;
      const nextUpdatedAt = res?.updatedAt || new Date().toISOString();

      workspaceRef.current = nextWorkspace;
      revisionRef.current = nextRev;
      dirtyRef.current = false;
      updatedAtRef.current = nextUpdatedAt;
      conflictRef.current = null;

      setWorkspaceState(nextWorkspace);
      setRevision(nextRev);
      setDirty(false);
      setConflict(null);
      setSyncError("");
      setSyncStatus("saved");
      writeLocalEnvelope(nextWorkspace, {
        rev: nextRev,
        isDirty: false,
        updatedAt: nextUpdatedAt,
        targetKey,
      });
      return { ok: true, workspace: nextWorkspace, revision: nextRev };
    } catch (err) {
      if (!isCurrentSession(gen, reqUserId)) return { stale: true };

      if (isConflictError(err)) {
        const conflictPayload = {
          serverRevision: Number.isInteger(err?.data?.revision)
            ? err.data.revision
            : expectedRevision + 1,
          serverWorkspace: err?.data?.workspace
            ? sanitizeWorkspace(err.data.workspace)
            : null,
          serverUpdatedAt: err?.data?.updatedAt || null,
        };
        workspaceRef.current = defaults;
        dirtyRef.current = true;
        conflictRef.current = conflictPayload;
        setWorkspaceState(defaults);
        setDirty(true);
        setConflict(conflictPayload);
        setSyncStatus("conflict");
        setSyncError("Workspace was modified on another device before reset.");
        writeLocalEnvelope(defaults, { rev: revisionRef.current, isDirty: true, targetKey });
        return { ok: false, conflict: true };
      }

      workspaceRef.current = defaults;
      dirtyRef.current = true;
      setWorkspaceState(defaults);
      setDirty(true);
      writeLocalEnvelope(defaults, { rev: revisionRef.current, isDirty: true, targetKey });
      if (isOfflineError(err)) {
        setSyncStatus("offline");
        setSyncError("Offline — reset saved locally.");
      } else {
        setSyncStatus("error");
        setSyncError(err?.message || "Failed to reset synced workspace.");
      }
      return { ok: false, error: err };
    } finally {
      inFlightRef.current = false;
    }
  }, [clearTimers, enableRemoteSync, isCurrentSession, service, workspaceKey, writeLocalEnvelope]);

  return {
    workspace,
    workspaceRef,
    revision,
    dirty,
    syncStatus,
    syncError,
    conflict,
    commitWorkspaceNow,
    scheduleWorkspaceCommit,
    flushRemoteSave,
    retrySync,
    resolveConflictUseRemote,
    resolveConflictKeepLocal,
    resetLayout,
  };
}

export default useWorkspaceLayout;
