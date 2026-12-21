import { useState, useEffect, useCallback, useRef } from "react";
import { PHASES } from "../runtime/constants.js";
import taskService from "@services/taskService.js";
import toast from "react-hot-toast";

export function mapTaskStatusToTodo(status) {
  if (status === "completed") return "Completed";
  if (status === "in-progress") return "In Progress";
  if (status === "cancelled") return "Cancelled";
  return "Not Started";
}

export function mapTodoStatusToBackend(status) {
  if (status === "Completed") return "completed";
  if (status === "In Progress") return "in-progress";
  if (status === "Cancelled") return "cancelled";
  return "todo";
}

/**
 * useFocusTasks
 *
 * Dedicated task and todo checklist hook for Focus sessions.
 *
 * Responsibilities:
 * - Always hydrates authoritative task state from taskService (`/api/task`) per session,
 *   including recovered sessions (never relying on hardcoded recovered `"Completed"` stubs)
 * - Isolates checklist items by runtime.taskIds when starting/resuming a task-scoped session
 * - Preserves task linking choices (`allTasks`) for Focus Notes across fresh & recovered sessions
 * - Provides functional race-safe optimistic CRUD with failure rollback via taskService
 */
export function useFocusTasks({ runtime }) {
  const { phase, sessionId, todos, commands } = runtime;
  const taskIds = runtime.taskIds ?? runtime?.state?.taskIds;
  const recoveredSnapshots = runtime?.state?.recoveredTaskSnapshots;

  const [allTasks, setAllTasks] = useState([]);
  const [newTodo, setNewTodo] = useState("");
  const [taskError, setTaskError] = useState(null);

  const hasHydratedKeyRef = useRef(null);
  const hydrationSeqRef = useRef(0);
  const tempIdSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const newTodoRef = useRef(newTodo);
  newTodoRef.current = newTodo;

  const todosRef = useRef(todos);
  todosRef.current = todos;
  const allTasksRef = useRef(allTasks);
  allTasksRef.current = allTasks;
  const snapshotsRef = useRef(recoveredSnapshots);
  snapshotsRef.current = recoveredSnapshots;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const updateTodos = useCallback(
    (updaterOrList) => {
      commands.setTodos(updaterOrList);
    },
    [commands]
  );

  // Reset hydration tracker on return to IDLE/LOADING, taskIds changes, or switching persisted sessions
  const taskIdsKey = Array.isArray(taskIds) ? taskIds.map(String).join(",") : "";
  const prevHydrationSessionRef = useRef(sessionId || null);

  useEffect(() => {
    if (phase === PHASES.IDLE || phase === PHASES.LOADING) {
      hasHydratedKeyRef.current = null;
      prevHydrationSessionRef.current = null;
      return;
    }
    const prevSid = prevHydrationSessionRef.current;
    // Allow null -> created sessionId inside the same newly started session without re-fetching
    if (prevSid && sessionId && prevSid !== sessionId) {
      hasHydratedKeyRef.current = null;
    }
    if (sessionId) {
      prevHydrationSessionRef.current = sessionId;
    }
  }, [phase, sessionId]);

  useEffect(() => {
    hasHydratedKeyRef.current = null;
  }, [taskIdsKey]);

  // Always hydrate authoritative task status & allTasks once per active/recovered session
  useEffect(() => {
    if (phase === PHASES.LOADING || phase === PHASES.IDLE) return;

    const hydrationKey = `hydrated:${taskIdsKey}`;
    if (hasHydratedKeyRef.current === hydrationKey) return;

    hasHydratedKeyRef.current = hydrationKey;
    const reqId = ++hydrationSeqRef.current;

    const fetchTasks = async () => {
      try {
        const res = await taskService.getTasks();
        if (!isMountedRef.current || hydrationSeqRef.current !== reqId) return;

        const tasks = Array.isArray(res?.data)
          ? res.data
          : Array.isArray(res)
          ? res
          : [];

        setAllTasks(tasks);
        setTaskError(null);

        const taskById = new Map();
        for (const t of tasks) {
          const idStr = String(t?._id || t?.id || "");
          if (idStr) taskById.set(idStr, t);
        }

        const snapshotById = new Map();
        for (const snap of snapshotsRef.current || []) {
          const sId = String(snap?.taskId || snap?.id || snap?._id || "");
          if (sId && !snapshotById.has(sId)) {
            snapshotById.set(sId, snap);
          }
        }

        const relevantIds = Array.isArray(taskIds) ? taskIds : [];
        const hydrated = [];
        const seenIds = new Set();

        if (relevantIds.length > 0) {
          for (const rawId of relevantIds) {
            const idStr = String(rawId || "");
            if (!idStr || seenIds.has(idStr)) continue;
            seenIds.add(idStr);

            const liveTask = taskById.get(idStr);
            if (liveTask) {
              hydrated.push({
                id: liveTask._id || liveTask.id,
                _id: liveTask._id || liveTask.id,
                title: liveTask.title,
                priority: liveTask.priority || "medium",
                status: mapTaskStatusToTodo(liveTask.status),
                createdAt: liveTask.createdAt,
              });
            } else {
              // Deleted or unavailable task: fall back gracefully without assuming "Completed"
              const snap = snapshotById.get(idStr);
              if (snap) {
                hydrated.push({
                  id: idStr,
                  _id: idStr,
                  title: snap.snapshotTitle || snap.title || "Unavailable task",
                  priority: snap.snapshotPriority || snap.priority || "medium",
                  status: "Not Started",
                  unavailable: true,
                });
              }
            }
          }
        } else {
          for (const t of tasks) {
            const idStr = String(t?._id || t?.id || "");
            if (!idStr || seenIds.has(idStr)) continue;
            if (t.status === "completed" || t.status === "cancelled") continue;
            seenIds.add(idStr);
            hydrated.push({
              id: t._id || t.id,
              _id: t._id || t.id,
              title: t.title,
              priority: t.priority || "medium",
              status: mapTaskStatusToTodo(t.status),
              createdAt: t.createdAt,
            });
          }
        }

        updateTodos((prevTodos) => {
          // Preserve any optimistic/newly created in-session todos added while hydration was in flight
          const hydratedIdSet = new Set(hydrated.map((item) => String(item.id)));
          const extraItems = (Array.isArray(prevTodos) ? prevTodos : []).filter((item) => {
            const itemId = String(item?.id || item?._id || "");
            if (!itemId || hydratedIdSet.has(itemId)) return false;
            return Boolean(item.isOptimistic || item.addedInSession);
          });
          return [...hydrated, ...extraItems];
        });
      } catch (err) {
        if (!isMountedRef.current || hydrationSeqRef.current !== reqId) return;
        console.error("[useFocusTasks] Failed to fetch tasks for Focus:", err);
        setTaskError(err?.message || "Failed to load tasks");
      }
    };

    fetchTasks();
  }, [phase, sessionId, taskIdsKey, taskIds, updateTodos]);

  const handleAddTodo = useCallback(
    async (overrideTitle) => {
      const rawTitle = typeof overrideTitle === "string" ? overrideTitle : newTodoRef.current;
      const trimmedTitle = rawTitle?.trim();
      if (!trimmedTitle) return { success: false };

      tempIdSeqRef.current += 1;
      const optimisticId = `temp-${Date.now()}-${tempIdSeqRef.current}`;
      const optimisticItem = {
        id: optimisticId,
        _id: optimisticId,
        title: trimmedTitle,
        status: "Not Started",
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        addedInSession: true,
      };

      setTaskError(null);
      updateTodos((prev) => [...(Array.isArray(prev) ? prev : []), optimisticItem]);
      if (typeof overrideTitle !== "string") {
        setNewTodo("");
      }

      try {
        const created = await taskService.createTask({
          title: trimmedTitle,
          dueDate: new Date(),
          priority: "medium",
        });

        const persistedTask = created?.data && typeof created.data === "object" ? created.data : created;
        const createdId = persistedTask?._id || persistedTask?.id;

        if (!isMountedRef.current) return { success: true, task: persistedTask };

        if (createdId) {
          const createdIdStr = String(createdId);
          updateTodos((prev) => {
            const list = Array.isArray(prev) ? prev : [];
            const alreadyHasPersisted = list.some(
              (item) =>
                item.id !== optimisticId &&
                (String(item.id) === createdIdStr || String(item._id) === createdIdStr)
            );

            if (alreadyHasPersisted) {
              return list.filter((item) => item.id !== optimisticId);
            }

            return list.map((item) =>
              item.id === optimisticId
                ? {
                    ...item,
                    id: createdId,
                    _id: createdId,
                    title: persistedTask.title || item.title,
                    priority: persistedTask.priority || item.priority || "medium",
                    status: persistedTask.status
                      ? mapTaskStatusToTodo(persistedTask.status)
                      : item.status,
                    createdAt: persistedTask.createdAt || item.createdAt,
                    isOptimistic: false,
                    addedInSession: true,
                  }
                : item
            );
          });

          setAllTasks((prev) => {
            if (prev.some((t) => String(t._id || t.id) === createdIdStr)) {
              return prev;
            }
            return [persistedTask, ...prev];
          });
        }
        return { success: true, task: persistedTask };
      } catch (err) {
        console.error("[useFocusTasks] Failed to create task in DB:", err);
        if (!isMountedRef.current) return { success: false, error: err };

        // Roll back only the failed optimistic entry without touching concurrent items
        updateTodos((prev) =>
          (Array.isArray(prev) ? prev : []).filter((item) => item.id !== optimisticId)
        );
        if (typeof overrideTitle !== "string" && !newTodoRef.current.trim()) {
          setNewTodo(trimmedTitle);
        }
        const msg = err?.message || "Failed to add task";
        setTaskError(msg);
        try {
          toast.error?.(msg);
        } catch {
          // Ignore toast errors in headless test environments
        }
        return { success: false, error: err };
      }
    },
    [updateTodos]
  );

  const handleUpdateTodoStatus = useCallback(
    async (id, status) => {
      if (!id) return;
      const target = (todosRef.current || []).find(
        (t) => String(t.id) === String(id) || String(t._id) === String(id)
      );
      if (target?.isOptimistic || target?.unavailable) return;

      const previousStatus = target?.status;
      const backendStatus = mapTodoStatusToBackend(status);

      setTaskError(null);
      updateTodos((prev) =>
        (Array.isArray(prev) ? prev : []).map((t) => {
          const match = String(t.id) === String(id) || String(t._id) === String(id);
          return match ? { ...t, status } : t;
        })
      );

      setAllTasks((prev) =>
        prev.map((t) => {
          const match = String(t._id || t.id) === String(id);
          return match ? { ...t, status: backendStatus } : t;
        })
      );

      try {
        await taskService.updateTask(id, { status: backendStatus });
      } catch (err) {
        console.error("[useFocusTasks] Failed to update task status:", err);
        if (!isMountedRef.current) return;
        if (previousStatus) {
          const prevBackend = mapTodoStatusToBackend(previousStatus);
          updateTodos((prev) =>
            (Array.isArray(prev) ? prev : []).map((t) => {
              const match = String(t.id) === String(id) || String(t._id) === String(id);
              return match ? { ...t, status: previousStatus } : t;
            })
          );
          setAllTasks((prev) =>
            prev.map((t) => {
              const match = String(t._id || t.id) === String(id);
              return match ? { ...t, status: prevBackend } : t;
            })
          );
        }
        setTaskError(err?.message || "Failed to update task status");
      }
    },
    [updateTodos]
  );

  const handleDeleteTodo = useCallback(
    async (id) => {
      if (!id) return;
      const targetIndex = (todosRef.current || []).findIndex(
        (t) => String(t.id) === String(id) || String(t._id) === String(id)
      );
      const removedTodo = targetIndex >= 0 ? todosRef.current[targetIndex] : null;
      if (removedTodo?.isOptimistic || removedTodo?.unavailable) return;

      const removedTask =
        (allTasksRef.current || []).find((t) => String(t._id || t.id) === String(id)) || null;
      setTaskError(null);
      updateTodos((prev) =>
        (Array.isArray(prev) ? prev : []).filter(
          (t) => String(t.id) !== String(id) && String(t._id) !== String(id)
        )
      );
      setAllTasks((prev) => prev.filter((t) => String(t._id || t.id) !== String(id)));

      try {
        await taskService.deleteTask(id);
      } catch (err) {
        console.error("[useFocusTasks] Failed to delete task:", err);
        if (!isMountedRef.current) return;
        if (removedTodo) {
          updateTodos((prev) => {
            const list = Array.isArray(prev) ? [...prev] : [];
            if (list.some((t) => String(t.id) === String(id))) return list;
            list.splice(Math.min(targetIndex, list.length), 0, removedTodo);
            return list;
          });
        }
        if (removedTask) {
          setAllTasks((prev) =>
            prev.some((t) => String(t._id || t.id) === String(id))
              ? prev
              : [removedTask, ...prev]
          );
        }
        setTaskError(err?.message || "Failed to delete task");
      }
    },
    [updateTodos]
  );

  const handleUpdateTodoTitle = useCallback(
    async (id, newTitle) => {
      if (!id || !newTitle?.trim()) return;
      const trimmed = newTitle.trim();
      const target = (todosRef.current || []).find(
        (t) => String(t.id) === String(id) || String(t._id) === String(id)
      );
      if (target?.isOptimistic || target?.unavailable) return;

      const previousTitle = target?.title;
      setTaskError(null);
      updateTodos((prev) =>
        (Array.isArray(prev) ? prev : []).map((t) => {
          const match = String(t.id) === String(id) || String(t._id) === String(id);
          return match ? { ...t, title: trimmed } : t;
        })
      );
      setAllTasks((prev) =>
        prev.map((t) => {
          const match = String(t._id || t.id) === String(id);
          return match ? { ...t, title: trimmed } : t;
        })
      );
      try {
        await taskService.updateTask(id, { title: trimmed });
      } catch (err) {
        console.error("[useFocusTasks] Failed to update task title:", err);
        if (!isMountedRef.current) return;
        if (previousTitle) {
          updateTodos((prev) =>
            (Array.isArray(prev) ? prev : []).map((t) => {
              const match = String(t.id) === String(id) || String(t._id) === String(id);
              return match ? { ...t, title: previousTitle } : t;
            })
          );
          setAllTasks((prev) =>
            prev.map((t) => {
              const match = String(t._id || t.id) === String(id);
              return match ? { ...t, title: previousTitle } : t;
            })
          );
        }
        setTaskError(err?.message || "Failed to update task title");
      }
    },
    [updateTodos]
  );

  return {
    allTasks,
    todos,
    newTodo,
    setNewTodo,
    taskError,
    onAddTodo: handleAddTodo,
    onUpdateTodoStatus: handleUpdateTodoStatus,
    onUpdateTodoTitle: handleUpdateTodoTitle,
    onDeleteTodo: handleDeleteTodo,
    updateTodos,
  };
}

export default useFocusTasks;
