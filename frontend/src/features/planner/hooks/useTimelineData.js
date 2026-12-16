import { useState, useEffect, useCallback, useContext, useRef } from "react";
import { useNavigate } from "react-router-dom";
import scheduleService from "../../../../services/scheduleService.js";
import routineService from "../../../../services/routineService.js";
import { getTodayProductDate } from "@/utils/dateUtils.js";
import toast from "react-hot-toast";
import { AuthContext } from "../../../../contexts/AuthContext.jsx";

export const START_HOUR = 6;
export const END_HOUR = 24;
export const TOTAL_MINUTES = (END_HOUR - START_HOUR) * 60; // 1080 minutes (6 AM to 12 AM midnight)

export const useTimelineData = (selectedDate, setSelectedDate) => {
  const navigate = useNavigate();
  const authCtx = useContext(AuthContext);
  const currentUserId = authCtx?.user?.id ?? null;
  const [blocks, setBlocks] = useState([]);
  const [routineOccurrences, setRoutineOccurrences] = useState([]);
  const [capacityAlert, setCapacityAlert] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);
  const [routinesError, setRoutinesError] = useState(null);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset timeline & advisory state whenever authenticated user changes
  useEffect(() => {
    loadSeqRef.current += 1;
    setBlocks([]);
    setRoutineOccurrences([]);
    setCapacityAlert(null);
    setError(null);
    setRoutinesError(null);
  }, [currentUserId]);

  // Fetch adaptive capacity alert for selected date
  const loadCapacityAlert = useCallback(async (dateStr) => {
    if (!dateStr) return;
    try {
      const alert = await scheduleService.getCapacityAlert({ date: dateStr });
      if (mountedRef.current) {
        setCapacityAlert(alert || null);
      }
    } catch (err) {
      console.error("Failed to load capacity alert:", err);
    }
  }, []);

  // Fetch blocks and routine occurrences for the selected calendar date
  const loadScheduleBlocks = useCallback(async (dateStr) => {
    if (!dateStr) return;
    const reqId = ++loadSeqRef.current;
    setIsLoading(true);
    setError(null);
    setRoutinesError(null);
    try {
      const [blocksRes, occsRes] = await Promise.allSettled([
        scheduleService.getScheduleBlocks({ date: dateStr }),
        routineService.getOccurrencesByDate(dateStr),
      ]);

      if (!mountedRef.current || reqId !== loadSeqRef.current) return;

      if (blocksRes.status === "rejected") {
        throw blocksRes.reason || new Error("Failed to load timeline schedule");
      }

      const data = blocksRes.value;
      setBlocks(Array.isArray(data) ? data : []);

      if (occsRes.status === "fulfilled") {
        setRoutineOccurrences(Array.isArray(occsRes.value) ? occsRes.value : []);
        setRoutinesError(null);
      } else {
        console.error("Failed to load routine occurrences:", occsRes.reason);
        setRoutineOccurrences([]);
        setRoutinesError(
          occsRes.reason?.message || "Could not load routine occurrences for this date."
        );
      }

      loadCapacityAlert(dateStr);
    } catch (err) {
      if (!mountedRef.current || reqId !== loadSeqRef.current) return;
      console.error("Failed to load schedule blocks:", err);
      setBlocks([]);
      setRoutineOccurrences([]);
      setError(err?.message || "Failed to load timeline schedule");
      toast.error("Could not load timeline for selected date");
    } finally {
      if (mountedRef.current && reqId === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [loadCapacityAlert]);

  useEffect(() => {
    loadScheduleBlocks(selectedDate);
  }, [selectedDate, loadScheduleBlocks]);

  // Date Navigation Helpers
  const goToDate = useCallback(
    (newDateStr) => {
      if (setSelectedDate) setSelectedDate(newDateStr);
    },
    [setSelectedDate]
  );

  const goToToday = useCallback(() => {
    goToDate(getTodayProductDate());
  }, [goToDate]);

  const goToPrevDay = useCallback(() => {
    if (!selectedDate) return;
    const [y, m, d] = selectedDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 1);
    const prevStr = dt.toISOString().split("T")[0];
    goToDate(prevStr);
  }, [selectedDate, goToDate]);

  const goToNextDay = useCallback(() => {
    if (!selectedDate) return;
    const [y, m, d] = selectedDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + 1);
    const nextStr = dt.toISOString().split("T")[0];
    goToDate(nextStr);
  }, [selectedDate, goToDate]);

  // Create a new ScheduleBlock
  const handleCreateBlock = useCallback(
    async ({ taskId, routineOccurrenceId, startTime, endTime, date }, options = {}) => {
      const targetDate = date || selectedDate;
      setIsSaving(true);
      try {
        const created = await scheduleService.createScheduleBlock({
          taskId,
          routineOccurrenceId,
          date: targetDate,
          startTime: startTime instanceof Date ? startTime.toISOString() : startTime,
          endTime: endTime instanceof Date ? endTime.toISOString() : endTime,
        });

        if (created) {
          setBlocks((prev) => [...prev, created]);
          loadCapacityAlert(selectedDate);
          toast.success(routineOccurrenceId ? "Routine scheduled on timeline" : "Task scheduled on timeline");
          return created;
        }
        return null;
      } catch (err) {
        console.error("Failed to create schedule block:", err);
        toast.error(err?.message || "Failed to schedule item");
        if (options?.rethrow) {
          throw err;
        }
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [selectedDate, loadCapacityAlert]
  );

  // Update an existing ScheduleBlock (optimistic with rollback)
  const handleUpdateBlock = useCallback(
    async (blockId, updates) => {
      const originalBlocks = [...blocks];
      setBlocks((prev) =>
        prev.map((b) => ((b._id || b.id) === blockId ? { ...b, ...updates } : b))
      );
      setIsSaving(true);
      try {
        const payload = { ...updates };
        if (payload.startTime instanceof Date) {
          payload.startTime = payload.startTime.toISOString();
        }
        if (payload.endTime instanceof Date) {
          payload.endTime = payload.endTime.toISOString();
        }
        if (payload.date instanceof Date) {
          payload.date = payload.date.toISOString();
        }

        const updated = await scheduleService.updateScheduleBlock(blockId, payload);
        if (updated) {
          setBlocks((prev) =>
            prev.map((b) => ((b._id || b.id) === blockId ? updated : b))
          );
          loadCapacityAlert(selectedDate);
        }
        return { ok: true, block: updated || null };
      } catch (err) {
        console.error("Failed to update schedule block:", err);
        toast.error(err.message || "Failed to update schedule block");
        // Rollback
        setBlocks(originalBlocks);
        return { ok: false, error: err };
      } finally {
        setIsSaving(false);
      }
    },
    [blocks, selectedDate, loadCapacityAlert]
  );

  // Delete a ScheduleBlock (optimistic with rollback)
  const handleDeleteBlock = useCallback(
    async (blockId) => {
      const originalBlocks = [...blocks];
      setBlocks((prev) => prev.filter((b) => (b._id || b.id) !== blockId));
      try {
        await scheduleService.deleteScheduleBlock(blockId);
        loadCapacityAlert(selectedDate);
        toast.success("Schedule block removed");
      } catch (err) {
        console.error("Failed to delete schedule block:", err);
        toast.error(err.message || "Failed to remove schedule block");
        // Rollback
        setBlocks(originalBlocks);
      }
    },
    [blocks, selectedDate, loadCapacityAlert]
  );

  const handleDismissCapacityAlert = useCallback(async () => {
    if (!selectedDate) return;
    const prevAlert = capacityAlert;
    setCapacityAlert((prev) =>
      prev
        ? { ...prev, isSuppressed: true, suppressionReason: "dismissed_for_date" }
        : prev
    );
    try {
      const res = await scheduleService.dismissCapacityAlert({ date: selectedDate });
      setCapacityAlert((prev) =>
        prev
          ? {
              ...prev,
              isSuppressed: true,
              dismissedUntil: res?.dismissedUntil ?? null,
              suppressionReason: res?.suppressionReason || "dismissed_for_date",
              advisoryId: res?.advisory?.id ?? prev.advisoryId ?? null,
              advisoryStatus: res?.advisory?.status ?? "dismissed",
            }
          : prev
      );
    } catch (err) {
      console.error("Failed to dismiss capacity alert:", err);
      setCapacityAlert(prevAlert);
      toast.error(err?.message || "Failed to dismiss advisory");
    }
  }, [selectedDate, capacityAlert]);

  const handleSnoozeCapacityAlert = useCallback(
    async (options = {}) => {
      if (!selectedDate) return;
      const prevAlert = capacityAlert;
      setCapacityAlert((prev) =>
        prev
          ? { ...prev, isSuppressed: true, suppressionReason: "snoozed" }
          : prev
      );
      try {
        const res = await scheduleService.snoozeCapacityAlert({
          date: selectedDate,
          ...options,
        });
        setCapacityAlert((prev) =>
          prev
            ? {
                ...prev,
                isSuppressed: true,
                dismissedUntil: res?.dismissedUntil ?? null,
                suppressionReason: res?.suppressionReason || "snoozed",
                advisoryId: res?.advisory?.id ?? prev.advisoryId ?? null,
                advisoryStatus: res?.advisory?.status ?? "snoozed",
              }
            : prev
        );
      } catch (err) {
        console.error("Failed to snooze capacity alert:", err);
        setCapacityAlert(prevAlert);
        toast.error(err?.message || "Failed to snooze advisory");
      }
    },
    [selectedDate, capacityAlert]
  );

  // Start Focus session from a ScheduleBlock.
  // Session creation is owned by Focus runtime (useFocusRuntime);
  // we pass scheduleBlockId in navigation context so the runtime can
  // validate the block and derive plannedDuration from the backend.
  const handleStartFocus = useCallback(
    (block) => {
      if (!block || block.status !== "scheduled") {
        toast.error("Can only start Focus from a scheduled block");
        return;
      }

      const durationSeconds = (block.durationMinutes || 25) * 60;
      const isRoutine = Boolean(block.routineOccurrenceId || block.routineOccurrence);
      const routineOcc = block.routineOccurrence;
      const routineOccId = block.routineOccurrenceId || routineOcc?.id || routineOcc?._id;
      const routineTitle = routineOcc?.snapshotTitle || routineOcc?.titleSnapshot || routineOcc?.title;
      const task   = block.taskId;
      const taskId = task?._id || (typeof task === "string" ? task : null);
      const title  = isRoutine
        ? (routineTitle || "Routine Focus")
        : (task?.title || "Scheduled Focus");

      navigate("/focus-page", {
        state: {
          scheduleBlockId: block._id || block.id,
          taskIds:         taskId ? [taskId] : [],
          routineOccurrenceId: routineOccId || null,
          routineTitle: isRoutine ? routineTitle : null,
          title,
          source:          "timeline",
          plannedDuration: durationSeconds,
          startTime:       block.startTime,
          endTime:         block.endTime,
          durationMinutes: block.durationMinutes,
        },
      });
    },
    [navigate]
  );

  return {
    blocks,
    routineOccurrences,
    capacityAlert,
    isLoading,
    isSaving,
    error,
    routinesError,
    refetch: () => loadScheduleBlocks(selectedDate),
    refreshCapacityAlert: () => loadCapacityAlert(selectedDate),
    dismissCapacityAlert: handleDismissCapacityAlert,
    snoozeCapacityAlert: handleSnoozeCapacityAlert,
    createBlock: handleCreateBlock,
    updateBlock: handleUpdateBlock,
    deleteBlock: handleDeleteBlock,
    startFocus: handleStartFocus,
    dateNav: {
      goToDate,
      goToToday,
      goToPrevDay,
      goToNextDay,
    },
  };
};
