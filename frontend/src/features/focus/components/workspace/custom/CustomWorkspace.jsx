import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { getUserScopedKey } from "@services/userStateService";
import { WorkspaceToolbar } from "./WorkspaceToolbar.jsx";
import { WorkspaceWidget } from "./WorkspaceWidget.jsx";
import { WIDGET_METADATA } from "./WidgetPalette.jsx";
import {
  SNAP_GRID,
  snapToGrid,
  findNearestFreePosition,
  constrainResize,
  fitLayoutToContainer,
} from "./layoutEngine.js";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FocusTaskCard } from "../../task/FocusTaskCard.jsx";
import { FocusTimerDisplay } from "../FocusTimerDisplay.jsx";
import { FocusControls } from "../FocusControls.jsx";
import { TodoList } from "../../task/TodoList.jsx";
import { CurrentProgress } from "../../progress/CurrentProgress.jsx";
import { Notes } from "../../notes/Notes.jsx";
import { DistractionsWidget } from "./widgets/DistractionsWidget.jsx";
import { SessionStatsWidget } from "./widgets/SessionStatsWidget.jsx";
import { MotivationalBanner } from "../../shared/MotivationalBanner.jsx";
import toast from "react-hot-toast";
import {
  resolveFocusTaskTitle,
  getActivePauseReason,
} from "../../../utils/sessionContext.js";

export const DEFAULT_CUSTOM_LAYOUT = [
  { id: "task", visible: true, x: 16, y: 16, width: 720, height: 176, zIndex: 1 },
  { id: "stats", visible: false, x: 752, y: 16, width: 432, height: 176, zIndex: 1 },
  { id: "timer", visible: true, x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
  { id: "controls", visible: true, x: 384, y: 208, width: 352, height: 192, zIndex: 2 },
  { id: "checklist", visible: true, x: 384, y: 416, width: 352, height: 384, zIndex: 2 },
  { id: "notes", visible: true, x: 752, y: 208, width: 432, height: 416, zIndex: 2 },
  { id: "progress", visible: false, x: 16, y: 640, width: 352, height: 256, zIndex: 1 },
  { id: "distractions", visible: false, x: 752, y: 640, width: 432, height: 256, zIndex: 1 },
  { id: "motivation", visible: false, x: 16, y: 816, width: 1168, height: 96, zIndex: 1 },
];

const NOOP = () => {};

function getMaxZIndex(items) {
  let max = 1;
  for (let i = 0; i < items.length; i++) {
    const z = items[i]?.zIndex || 1;
    if (z > max) max = z;
  }
  return max;
}

function isAlreadyUniquelyOnTop(items, widgetId) {
  const maxZ = getMaxZIndex(items);
  let targetZ = 0;
  let countAtMax = 0;
  for (let i = 0; i < items.length; i++) {
    const w = items[i];
    const z = w?.zIndex || 1;
    if (z === maxZ) countAtMax += 1;
    if (w?.id === widgetId) targetZ = z;
  }
  return targetZ === maxZ && countAtMax === 1;
}

function sanitizeLayout(rawLayout) {
  if (!Array.isArray(rawLayout) || rawLayout.length === 0) return DEFAULT_CUSTOM_LAYOUT;
  return DEFAULT_CUSTOM_LAYOUT.map((defaultWidget) => {
    const existing = rawLayout.find((w) => w.id === defaultWidget.id);
    if (!existing) return defaultWidget;
    return {
      ...defaultWidget,
      ...existing,
      x: typeof existing.x === "number" ? existing.x : defaultWidget.x,
      y: typeof existing.y === "number" ? existing.y : defaultWidget.y,
      width: typeof existing.width === "number" ? existing.width : defaultWidget.width,
      height: typeof existing.height === "number" ? existing.height : defaultWidget.height,
      visible: typeof existing.visible === "boolean" ? existing.visible : defaultWidget.visible,
      zIndex: typeof existing.zIndex === "number" ? existing.zIndex : defaultWidget.zIndex,
    };
  });
}

export const CustomWorkspace = ({
  userId,
  runtime,
  timerData,
  settings,
  notesProps,
  todos,
  newTodo,
  setNewTodo,
  onAddTodo,
  onUpdateTodoStatus,
  onUpdateTodoTitle,
  onDeleteTodo,
  sessionReview,
  onDistractionToggle,
  navContext,
  handleStart,
  handleStop,
  handleReset,
  selectedDuration,
  setSelectedDuration,
  portalContainer,
}) => {
  const containerRef = useRef(null);
  const [containerWidth, setContainerWidth] = useState(1200);
  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedWidgetId, setSelectedWidgetId] = useState(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [layoutSaveStatus, setLayoutSaveStatus] = useState("idle");

  // Transient drag & resize previews separated from committed layout state
  const [dragPreview, setDragPreview] = useState(null);
  const [resizePreview, setResizePreview] = useState(null);

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" && typeof window.innerWidth === "number"
      ? window.innerWidth
      : 1280
  );

  const isMobile = viewportWidth < 768;
  const isTablet = !isMobile && (viewportWidth < 1024 || containerWidth < 1024);
  const isFreeform = !isMobile && !isTablet;

  useEffect(() => {
    const handleResize = () => {
      if (typeof window?.innerWidth === "number") {
        setViewportWidth(window.innerWidth);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!isFreeform && isEditMode) {
      activeInteractionCleanupRef.current?.({ cancel: true });
      setIsEditMode(false);
      setSelectedWidgetId(null);
    }
  }, [isFreeform, isEditMode]);

  // Measure container dimensions
  useEffect(() => {
    if (!containerRef.current) return;
    const updateWidth = () => {
      if (containerRef.current) {
        const w = containerRef.current.clientWidth;
        if (w > 0) setContainerWidth(w);
      }
    };
    updateWidth();
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // User-scoped layout persistence key
  const storageKey = useMemo(
    () => getUserScopedKey("focus_custom_layout_v3", userId),
    [userId]
  );

  // Initial load
  const [layout, setLayout] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        return sanitizeLayout(parsed);
      }
    } catch {}
    return DEFAULT_CUSTOM_LAYOUT;
  });

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const containerWidthRef = useRef(containerWidth);
  containerWidthRef.current = containerWidth;

  const activeInteractionCleanupRef = useRef(null);
  const debounceTimerRef = useRef(null);
  const pendingSaveLayoutRef = useRef(null);

  // Pure storage write helper (never invoked inside a React state updater)
  const persistLayoutNow = useCallback(
    (newLayout, { announceSaved = false } = {}) => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingSaveLayoutRef.current = null;
      try {
        localStorage.setItem(storageKey, JSON.stringify(newLayout));
        if (announceSaved) {
          setLayoutSaveStatus("saved");
        }
        return true;
      } catch (err) {
        console.error("Failed to save custom layout:", err);
        setLayoutSaveStatus("error");
        toast.error("Could not save workspace layout locally.");
        return false;
      }
    },
    [storageKey]
  );

  const scheduleDebouncedSave = useCallback(
    (newLayout) => {
      pendingSaveLayoutRef.current = newLayout;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        const toSave = pendingSaveLayoutRef.current;
        pendingSaveLayoutRef.current = null;
        if (!toSave) return;
        try {
          localStorage.setItem(storageKey, JSON.stringify(toSave));
        } catch (err) {
          console.error("Failed to save custom layout:", err);
          setLayoutSaveStatus("error");
          toast.error("Could not save workspace layout locally.");
        }
      }, 250);
    },
    [storageKey]
  );

  // Re-read if user changes
  useEffect(() => {
    activeInteractionCleanupRef.current?.({ cancel: true });
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingSaveLayoutRef.current = null;

    let next = DEFAULT_CUSTOM_LAYOUT;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        next = sanitizeLayout(parsed);
      }
    } catch {}
    layoutRef.current = next;
    setLayout(next);
  }, [storageKey]);

  // Cancel active drag/resize listeners & flush pending debounced writes on unmount
  useEffect(() => {
    return () => {
      activeInteractionCleanupRef.current?.({ cancel: true });
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingSaveLayoutRef.current) {
        const latest = pendingSaveLayoutRef.current;
        pendingSaveLayoutRef.current = null;
        try {
          localStorage.setItem(storageKey, JSON.stringify(latest));
        } catch {
          // ignore storage failure on unmount
        }
      }
    };
  }, [storageKey]);

  // Bring selected widget to front (pure state update + debounced persistence)
  const bringToFront = useCallback(
    (widgetId) => {
      const prev = layoutRef.current;
      if (isAlreadyUniquelyOnTop(prev, widgetId)) return;
      const maxZ = getMaxZIndex(prev);
      const updated = prev.map((w) =>
        w.id === widgetId ? { ...w, zIndex: maxZ + 1 } : w
      );
      layoutRef.current = updated;
      setLayout(updated);
      scheduleDebouncedSave(updated);
    },
    [scheduleDebouncedSave]
  );

  // Toggle widget visibility with automatic collision-free placement
  const handleToggleWidget = useCallback(
    (widgetId) => {
      const prev = layoutRef.current;
      const target = prev.find((w) => w.id === widgetId);
      if (!target) return;

      const willBeVisible = !target.visible;
      let nextPos = { x: target.x, y: target.y };

      if (willBeVisible) {
        const otherVisible = prev.filter((w) => w.visible && w.id !== widgetId);
        nextPos = findNearestFreePosition({
          targetX: target.x || SNAP_GRID,
          targetY: target.y || SNAP_GRID,
          width: target.width,
          height: target.height,
          otherWidgets: otherVisible,
          containerWidth: containerWidthRef.current,
        });
      }

      const updated = prev.map((w) =>
        w.id === widgetId
          ? { ...w, visible: willBeVisible, x: nextPos.x, y: nextPos.y }
          : w
      );
      layoutRef.current = updated;
      setLayout(updated);
      persistLayoutNow(updated);
    },
    [persistLayoutNow]
  );

  // Fit layout non-destructively when container width is narrower than saved wide coords
  const effectiveLayout = useMemo(
    () =>
      isFreeform
        ? fitLayoutToContainer(layout, containerWidth, WIDGET_METADATA)
        : layout,
    [isFreeform, layout, containerWidth]
  );
  const effectiveLayoutRef = useRef(effectiveLayout);
  effectiveLayoutRef.current = effectiveLayout;

  // Reset to default layout (opens fullscreen-safe confirmation modal)
  const handleResetLayout = useCallback(() => {
    setShowResetConfirm(true);
  }, []);

  const confirmResetLayout = useCallback(() => {
    activeInteractionCleanupRef.current?.({ cancel: true });
    layoutRef.current = DEFAULT_CUSTOM_LAYOUT;
    setLayout(DEFAULT_CUSTOM_LAYOUT);
    persistLayoutNow(DEFAULT_CUSTOM_LAYOUT, { announceSaved: true });
    setShowResetConfirm(false);
    toast.success("Workspace reset to default layout");
  }, [persistLayoutNow]);

  const handleKeyboardAdjustWidget = useCallback(
    (widgetId, { type, dx = 0, dy = 0, dw = 0, dh = 0 }) => {
      if (!isEditMode || !isFreeform) return;
      const baseLayout = effectiveLayoutRef.current;
      const targetWidget = baseLayout.find((w) => w.id === widgetId);
      if (!targetWidget) return;

      const otherVisible = baseLayout.filter((w) => w.visible && w.id !== widgetId);
      const widthLimit = containerWidthRef.current;
      const meta = WIDGET_METADATA[widgetId] || {};
      let updated;

      if (type === "move") {
        const nextPos = findNearestFreePosition({
          targetX: Math.max(SNAP_GRID, targetWidget.x + dx),
          targetY: Math.max(SNAP_GRID, targetWidget.y + dy),
          width: targetWidget.width,
          height: targetWidget.height,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
        });
        updated = baseLayout.map((w) =>
          w.id === widgetId ? { ...w, x: nextPos.x, y: nextPos.y } : w
        );
      } else {
        const constrained = constrainResize({
          targetWidget,
          intendedWidth: targetWidget.width + dw,
          intendedHeight: targetWidget.height + dh,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
          minWidth: meta.minWidth || 280,
          minHeight: meta.minHeight || 120,
        });
        updated = baseLayout.map((w) =>
          w.id === widgetId
            ? { ...w, width: constrained.width, height: constrained.height }
            : w
        );
      }

      layoutRef.current = updated;
      setLayout(updated);
      scheduleDebouncedSave(updated);
    },
    [isEditMode, isFreeform, scheduleDebouncedSave]
  );

  const handleSelectWidget = useCallback(
    (widgetId) => {
      setSelectedWidgetId(widgetId);
      bringToFront(widgetId);
    },
    [bringToFront]
  );

  // RAF-coalesced drag and drop with snapped-cell collision deduplication
  const handleDragStart = useCallback(
    (widgetId, e) => {
      if (!isEditMode) return;
      e.preventDefault();
      e.stopPropagation();

      activeInteractionCleanupRef.current?.({ cancel: true });

      const currentLayout = effectiveLayoutRef.current;
      const targetWidget = currentLayout.find((w) => w.id === widgetId);
      if (!targetWidget) return;

      setSelectedWidgetId(widgetId);

      const startPointerX = e.clientX;
      const startPointerY = e.clientY;
      const initialX = targetWidget.x;
      const initialY = targetWidget.y;
      const widgetW = targetWidget.width;
      const widgetH = targetWidget.height;
      const widthLimit = containerWidthRef.current;
      const maxVisualX = Math.max(SNAP_GRID, widthLimit - widgetW - SNAP_GRID);
      const otherVisible = currentLayout.filter((w) => w.visible && w.id !== widgetId);

      let latestPointerX = startPointerX;
      let latestPointerY = startPointerY;
      let lastVisualX = initialX;
      let lastVisualY = initialY;
      let lastSnappedX = snapToGrid(initialX);
      let lastSnappedY = snapToGrid(initialY);
      let currentBestFreePos = { x: initialX, y: initialY };
      let rafId = null;
      let finished = false;

      setDragPreview({
        widgetId,
        offset: { x: 0, y: 0 },
        drop: {
          x: initialX,
          y: initialY,
          width: widgetW,
          height: widgetH,
        },
      });

      const computeFrame = () => {
        const dx = latestPointerX - startPointerX;
        const dy = latestPointerY - startPointerY;

        const boundedVisualX = Math.max(SNAP_GRID, Math.min(maxVisualX, initialX + dx));
        const boundedVisualY = Math.max(SNAP_GRID, initialY + dy);

        if (boundedVisualX === lastVisualX && boundedVisualY === lastVisualY) {
          return;
        }
        lastVisualX = boundedVisualX;
        lastVisualY = boundedVisualY;

        const snappedX = snapToGrid(boundedVisualX);
        const snappedY = snapToGrid(boundedVisualY);

        if (snappedX !== lastSnappedX || snappedY !== lastSnappedY) {
          lastSnappedX = snappedX;
          lastSnappedY = snappedY;
          currentBestFreePos = findNearestFreePosition({
            targetX: boundedVisualX,
            targetY: boundedVisualY,
            width: widgetW,
            height: widgetH,
            otherWidgets: otherVisible,
            containerWidth: widthLimit,
          });
        }

        setDragPreview({
          widgetId,
          offset: {
            x: boundedVisualX - initialX,
            y: boundedVisualY - initialY,
          },
          drop: {
            x: currentBestFreePos.x,
            y: currentBestFreePos.y,
            width: widgetW,
            height: widgetH,
          },
        });
      };

      const flushFrame = () => {
        rafId = null;
        if (!finished) {
          computeFrame();
        }
      };

      const handlePointerMove = (moveEvent) => {
        if (finished) return;
        latestPointerX = moveEvent.clientX;
        latestPointerY = moveEvent.clientY;
        if (rafId === null) {
          rafId = requestAnimationFrame(flushFrame);
        }
      };

      const detach = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handleCancel);
        window.removeEventListener("keydown", handleEscape);
        if (activeInteractionCleanupRef.current === cleanup) {
          activeInteractionCleanupRef.current = null;
        }
      };

      const handleCancel = () => {
        if (finished) return;
        finished = true;
        detach();
        setDragPreview(null);
      };

      const handleEscape = (keyEvent) => {
        if (keyEvent.key === "Escape") {
          handleCancel();
        }
      };

      const handlePointerUp = (upEvent) => {
        if (finished) return;
        if (typeof upEvent?.clientX === "number" && typeof upEvent?.clientY === "number") {
          latestPointerX = upEvent.clientX;
          latestPointerY = upEvent.clientY;
        }
        computeFrame();
        finished = true;
        detach();
        setDragPreview(null);

        const latest = layoutRef.current;
        const maxZ = getMaxZIndex(latest);
        const alreadyTop = isAlreadyUniquelyOnTop(latest, widgetId);
        const updated = latest.map((w) =>
          w.id === widgetId
            ? {
                ...w,
                x: currentBestFreePos.x,
                y: currentBestFreePos.y,
                zIndex: alreadyTop ? w.zIndex : maxZ + 1,
              }
            : w
        );
        layoutRef.current = updated;
        setLayout(updated);
        persistLayoutNow(updated);
      };

      const cleanup = ({ cancel = false } = {}) => {
        if (cancel) {
          handleCancel();
        } else {
          detach();
        }
      };

      activeInteractionCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handleCancel);
      window.addEventListener("keydown", handleEscape);
    },
    [isEditMode, persistLayoutNow]
  );

  // RAF-coalesced resize with snapped constraint deduplication
  const handleResizeStart = useCallback(
    (widgetId, e) => {
      if (!isEditMode) return;
      e.preventDefault();
      e.stopPropagation();

      activeInteractionCleanupRef.current?.({ cancel: true });

      const currentResizeLayout = effectiveLayoutRef.current;
      const targetWidget = currentResizeLayout.find((w) => w.id === widgetId);
      if (!targetWidget) return;

      setSelectedWidgetId(widgetId);

      const startPointerX = e.clientX;
      const startPointerY = e.clientY;
      const initialW = targetWidget.width;
      const initialH = targetWidget.height;
      const meta = WIDGET_METADATA[widgetId] || {};
      const minW = meta.minWidth || 280;
      const minH = meta.minHeight || 120;
      const widthLimit = containerWidthRef.current;
      const otherVisible = currentResizeLayout.filter((w) => w.visible && w.id !== widgetId);

      let latestPointerX = startPointerX;
      let latestPointerY = startPointerY;
      let lastW = initialW;
      let lastH = initialH;
      let rafId = null;
      let finished = false;

      setResizePreview({
        widgetId,
        size: { width: initialW, height: initialH },
      });

      const computeFrame = () => {
        const dx = latestPointerX - startPointerX;
        const dy = latestPointerY - startPointerY;

        const constrained = constrainResize({
          targetWidget,
          intendedWidth: initialW + dx,
          intendedHeight: initialH + dy,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
          minWidth: minW,
          minHeight: minH,
        });

        if (constrained.width === lastW && constrained.height === lastH) {
          return;
        }
        lastW = constrained.width;
        lastH = constrained.height;

        setResizePreview({
          widgetId,
          size: { width: constrained.width, height: constrained.height },
        });
      };

      const flushFrame = () => {
        rafId = null;
        if (!finished) {
          computeFrame();
        }
      };

      const handlePointerMove = (moveEvent) => {
        if (finished) return;
        latestPointerX = moveEvent.clientX;
        latestPointerY = moveEvent.clientY;
        if (rafId === null) {
          rafId = requestAnimationFrame(flushFrame);
        }
      };

      const detach = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handleCancel);
        window.removeEventListener("keydown", handleEscape);
        if (activeInteractionCleanupRef.current === cleanup) {
          activeInteractionCleanupRef.current = null;
        }
      };

      const handleCancel = () => {
        if (finished) return;
        finished = true;
        detach();
        setResizePreview(null);
      };

      const handleEscape = (keyEvent) => {
        if (keyEvent.key === "Escape") {
          handleCancel();
        }
      };

      const handlePointerUp = (upEvent) => {
        if (finished) return;
        if (typeof upEvent?.clientX === "number" && typeof upEvent?.clientY === "number") {
          latestPointerX = upEvent.clientX;
          latestPointerY = upEvent.clientY;
        }
        computeFrame();
        finished = true;
        detach();
        setResizePreview(null);

        const latest = layoutRef.current;
        const maxZ = getMaxZIndex(latest);
        const alreadyTop = isAlreadyUniquelyOnTop(latest, widgetId);
        const updated = latest.map((w) =>
          w.id === widgetId
            ? {
                ...w,
                width: lastW,
                height: lastH,
                zIndex: alreadyTop ? w.zIndex : maxZ + 1,
              }
            : w
        );
        layoutRef.current = updated;
        setLayout(updated);
        persistLayoutNow(updated);
      };

      const cleanup = ({ cancel = false } = {}) => {
        if (cancel) {
          handleCancel();
        } else {
          detach();
        }
      };

      activeInteractionCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handleCancel);
      window.addEventListener("keydown", handleEscape);
    },
    [isEditMode, persistLayoutNow]
  );

  // Dynamic canvas height to ensure all widgets have full breathing room
  const canvasHeight = useMemo(() => {
    const visible = effectiveLayout.filter((w) => w.visible);
    if (visible.length === 0) return 600;
    const maxY = Math.max(
      ...visible.map((w) => (w.y || 0) + (w.height || 200))
    );
    return Math.max(880, maxY + 80);
  }, [effectiveLayout]);

  const {
    phase,
    sessionTitle,
    currentSegment,
    segmentIndex,
    segments,
    isRunning,
    isPaused,
    isIdle,
    isCompleted,
    isCompleting,
    commands,
    state,
  } = runtime;

  const totalFocusSegments = segments.filter((s) => s.type === "focus").length || 1;
  const completedFocusSegments = segments.filter((s) => s.type === "focus" && s.completedAt).length;
  const totalBreakSegments = segments.filter((s) => s.type === "break").length || 0;
  const completedBreakSegments = segments.filter((s) => s.type === "break" && s.completedAt).length;

  const activeTaskTitle = useMemo(
    () =>
      resolveFocusTaskTitle({
        runtimeState: state,
        sessionTitle,
        todos,
        navContext,
      }),
    [sessionTitle, state, todos, navContext]
  );

  const activePauseReason = useMemo(
    () => getActivePauseReason(state.pauseEvents, isPaused),
    [state.pauseEvents, isPaused]
  );

  const handleUpdateTitle = (newTitle) => {
    const trimmed = newTitle?.trim();
    if (!trimmed) return;
    commands.setTitle(trimmed);
    const linkedTaskId = state.taskIds?.[0];
    if (linkedTaskId && onUpdateTodoTitle) {
      onUpdateTodoTitle(linkedTaskId, trimmed);
    }
  };

  // Render individual widget contents directly as clean content surfaces
  const renderWidgetContent = (widgetId) => {
    switch (widgetId) {
      case "task":
        return (
          <div className="p-3 sm:p-5 h-full flex flex-col justify-center">
            <FocusTaskCard
              taskTitle={activeTaskTitle}
              setTaskTitle={handleUpdateTitle}
              navContext={navContext}
              runtimeState={state}
              isScheduled={state.isScheduled}
              scheduleBlock={state.scheduleBlockId}
              currentSegment={currentSegment}
              segmentIndex={segmentIndex}
              totalSegments={segments.length}
              totalFocusSegments={totalFocusSegments}
              totalBreakSegments={totalBreakSegments}
              plannedDuration={state.plannedDuration}
              todos={todos}
            />
          </div>
        );

      case "timer":
        return (
          <div className="p-3 sm:p-4 flex items-center justify-center h-full">
            <FocusTimerDisplay
              runtime={runtime}
              timeLeft={
                timerData
                  ? isIdle && timerData.elapsed === 0
                    ? selectedDuration
                    : timerData.timeLeft
                  : undefined
              }
              elapsed={timerData?.elapsed}
              currentSegment={currentSegment}
              isIdle={isIdle}
              isRunning={isRunning}
              plannedDuration={selectedDuration}
              onSelectDuration={setSelectedDuration}
              totalFocusSegments={totalFocusSegments}
              completedFocusSegments={completedFocusSegments}
              totalBreakSegments={totalBreakSegments}
              completedBreakSegments={completedBreakSegments}
            />
          </div>
        );

      case "controls":
        return (
          <div className="p-3 sm:p-4 flex items-center justify-center h-full">
            <FocusControls
              phase={phase}
              isRunning={isRunning}
              isPaused={isPaused}
              isCompleting={isCompleting}
              currentSegment={currentSegment}
              onStart={handleStart}
              onPause={() => commands.pause()}
              onResume={() => commands.resume()}
              onStop={handleStop}
              onReset={handleReset}
              onSkipBreak={() => commands.skipBreak()}
              activePauseReason={activePauseReason}
              onSelectPauseReason={(reason) => commands.setPauseReason(reason)}
            />
          </div>
        );

      case "checklist":
        return (
          <div className="p-3 sm:p-4 flex flex-col h-full">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border/40 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Task Checklist
              </span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-foreground">
                {todos.filter((t) => t.status === "Completed").length} / {todos.length}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
              <TodoList
                todos={todos}
                newTodo={newTodo}
                setNewTodo={setNewTodo}
                onAddTodo={onAddTodo}
                onUpdateStatus={onUpdateTodoStatus}
                onDeleteTodo={onDeleteTodo}
                show={true}
                hideHeader={true}
              />
            </div>
          </div>
        );

      case "notes":
        return (
          <div className="p-3 sm:p-4 flex flex-col h-full">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border/40 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Focus Scratchpad
              </span>
            </div>
            <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
              {notesProps && (
                <Notes
                  notes={notesProps.notes}
                  todos={todos}
                  tasks={notesProps.tasks}
                  createNote={notesProps.createNote}
                  updateNote={notesProps.updateNote}
                  deleteNote={notesProps.deleteNote}
                  show={true}
                  hideHeader={true}
                />
              )}
            </div>
          </div>
        );

      case "progress":
        return (
          <div className="p-3 sm:p-4 flex flex-col h-full">
            <CurrentProgress
              todos={todos}
              runtime={runtime}
              show={true}
              hideHeader={true}
            />
          </div>
        );

      case "distractions":
        return (
          <div className="p-2 sm:p-3 h-full">
            <DistractionsWidget
              sessionReview={sessionReview}
              onDistractionToggle={onDistractionToggle}
            />
          </div>
        );

      case "motivation":
        return (
          <div className="p-2 sm:p-3 h-full flex items-center justify-center">
            <MotivationalBanner show={true} />
          </div>
        );

      case "stats":
        return (
          <div className="p-2 sm:p-3 h-full">
            <SessionStatsWidget
              runtime={runtime}
              timerData={timerData}
              totalFocusSegments={totalFocusSegments}
              completedFocusSegments={completedFocusSegments}
              totalBreakSegments={totalBreakSegments}
              completedBreakSegments={completedBreakSegments}
            />
          </div>
        );

      default:
        return null;
    }
  };

  const visibleWidgets = useMemo(
    () => effectiveLayout.filter((w) => w.visible),
    [effectiveLayout]
  );

  const visibleIdsKey = visibleWidgets.map((w) => w.id).join("|");
  const handleSaveManual = useCallback(
    () => persistLayoutNow(layoutRef.current, { announceSaved: true }),
    [persistLayoutNow]
  );
  const handleSetEditMode = useCallback((nextVal) => {
    setLayoutSaveStatus("idle");
    setIsEditMode(nextVal);
  }, []);

  const widgetContentById = useMemo(
    () => ({
      task: renderWidgetContent("task"),
      stats: renderWidgetContent("stats"),
      timer: renderWidgetContent("timer"),
      controls: renderWidgetContent("controls"),
      checklist: renderWidgetContent("checklist"),
      notes: renderWidgetContent("notes"),
      progress: renderWidgetContent("progress"),
      distractions: renderWidgetContent("distractions"),
      motivation: renderWidgetContent("motivation"),
    }),
    // Only recompute widget content elements when data props or visible widget set changes,
    // never during active drag/resize preview updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      visibleIdsKey,
      runtime,
      todos,
      newTodo,
      notesProps,
      sessionReview,
      selectedDuration,
      activeTaskTitle,
      activePauseReason,
      totalFocusSegments,
      completedFocusSegments,
      totalBreakSegments,
      completedBreakSegments,
    ]
  );

  return (
    <div className="w-full max-w-7xl mx-auto px-2 sm:px-6 py-4 flex flex-col motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      {/* Workspace Toolbar */}
      <WorkspaceToolbar
        isEditMode={isEditMode}
        setIsEditMode={handleSetEditMode}
        isFreeform={isFreeform}
        saveStatus={layoutSaveStatus}
        layout={layout}
        onToggleWidget={handleToggleWidget}
        onResetLayout={handleResetLayout}
        onSaveLayout={handleSaveManual}
      />

      {/* Mobile stacked / Tablet 2-col responsive grid layout */}
      {!isFreeform ? (
        <div
          ref={containerRef}
          className={
            isMobile
              ? "flex flex-col gap-3 w-full"
              : "grid grid-cols-1 md:grid-cols-2 gap-3 w-full"
          }
        >
          {visibleWidgets.map((widget) => (
            <WorkspaceWidget
              key={widget.id}
              widget={widget}
              isEditMode={false}
              isSelected={false}
              isDragging={false}
              isMobile={isMobile}
              isStackedGrid={!isMobile}
              onSelect={NOOP}
              onDragStart={NOOP}
              onResizeStart={NOOP}
              onKeyboardAdjust={NOOP}
              onHide={handleToggleWidget}
            >
              {widgetContentById[widget.id]}
            </WorkspaceWidget>
          ))}
        </div>
      ) : (
        /* Desktop freeform canvas */
        <div
          ref={containerRef}
          onClick={() => {
            if (isEditMode) setSelectedWidgetId(null);
          }}
          className={`relative w-full rounded-2xl motion-safe:transition-colors motion-safe:duration-200 select-none ${
            isEditMode
              ? "bg-secondary/20 border-2 border-dashed border-primary/30"
              : "bg-transparent border border-transparent"
          }`}
          style={{ minHeight: `${canvasHeight}px` }}
        >
          {/* Subtle Grid Dots Guide (Edit Layout Mode Only) */}
          {isEditMode && (
            <div
              className="absolute inset-0 pointer-events-none opacity-20 rounded-2xl"
              style={{
                backgroundImage:
                  "radial-gradient(circle, currentColor 1px, transparent 1px)",
                backgroundSize: `${SNAP_GRID * 2}px ${SNAP_GRID * 2}px`,
              }}
            />
          )}

          {/* Real-time Collision-Free Drop Preview Ghost Box */}
          {dragPreview && (
            <div
              style={{
                position: "absolute",
                left: `${dragPreview.drop.x}px`,
                top: `${dragPreview.drop.y}px`,
                width: `${dragPreview.drop.width}px`,
                height: `${dragPreview.drop.height}px`,
                zIndex: 4,
              }}
              className="rounded-2xl border-2 border-dashed border-primary/70 bg-primary/10 shadow-inner pointer-events-none motion-safe:transition-all motion-safe:duration-75 flex items-center justify-center"
            >
              <span className="text-[10px] font-bold text-primary px-2.5 py-0.5 rounded-full bg-popover border border-primary/30 shadow-xs">
                Placement Area
              </span>
            </div>
          )}

          {/* Render Active Widgets */}
          {visibleWidgets.map((widget) => {
            const isDragging = dragPreview?.widgetId === widget.id;
            const isResizing = resizePreview?.widgetId === widget.id;
            return (
              <WorkspaceWidget
                key={widget.id}
                widget={widget}
                isEditMode={isEditMode}
                isSelected={selectedWidgetId === widget.id}
                isDragging={isDragging}
                isResizing={isResizing}
                dragOffset={isDragging ? dragPreview.offset : null}
                resizePreview={isResizing ? resizePreview.size : null}
                isMobile={false}
                isStackedGrid={false}
                onSelect={handleSelectWidget}
                onDragStart={handleDragStart}
                onResizeStart={handleResizeStart}
                onKeyboardAdjust={handleKeyboardAdjustWidget}
                onHide={handleToggleWidget}
              >
                {widgetContentById[widget.id]}
              </WorkspaceWidget>
            );
          })}
        </div>
      )}

      <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <DialogContent container={portalContainer} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset workspace layout?</DialogTitle>
            <DialogDescription>
              Restore default widget sizes, visibility, and positions for Custom mode.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowResetConfirm(false)}
            >
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={confirmResetLayout}>
              Reset Layout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CustomWorkspace;
