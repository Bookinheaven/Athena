import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { WorkspaceToolbar } from "./WorkspaceToolbar.jsx";
import { WorkspaceWidget } from "./WorkspaceWidget.jsx";
import { WidgetInstanceRenderer } from "./WidgetInstanceRenderer.jsx";
import { WidgetConfigDialog } from "./WidgetConfigDialog.jsx";
import {
  COMPONENT_REGISTRY,
  getComponentLimits,
} from "./componentRegistry.js";
import {
  createComponentInstance,
  getMaxZIndex,
  getWorkspaceStorageKeys,
  normalizeInstanceConfig,
} from "./workspaceSchema.js";
import { useWorkspaceLayout } from "../../../hooks/useWorkspaceLayout.js";
import {
  SNAP_GRID,
  snapToGrid,
  getRect,
  computeAnchorX,
  findNearestFreePosition,
  constrainResize,
  fitLayoutToContainer,
  sortInstancesForResponsiveView,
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
import toast from "react-hot-toast";
import {
  resolveFocusTaskTitle,
  getActivePauseReason,
} from "../../../utils/sessionContext.js";

const NOOP = () => {};

function isAlreadyUniquelyOnTop(instances, instanceId) {
  const maxZ = getMaxZIndex(instances);
  let targetZ = 0;
  let countAtMax = 0;
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const z = inst?.layout?.zIndex ?? inst?.zIndex ?? 1;
    if (z === maxZ) countAtMax += 1;
    if (inst?.id === instanceId) targetZ = z;
  }
  return targetZ === maxZ && countAtMax === 1;
}

export const CustomWorkspace = ({
  userId,
  runtime,
  timerData,
  notesProps,
  todos,
  onAddTodo,
  onUpdateTodoStatus,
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
  const [configuringInstanceId, setConfiguringInstanceId] = useState(null);
  const [previewConfig, setPreviewConfig] = useState(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showConflictDialog, setShowConflictDialog] = useState(false);
  const [confirmOverwriteRemote, setConfirmOverwriteRemote] = useState(false);
  const [isResolvingConflict, setIsResolvingConflict] = useState(false);

  // Transient drag & resize previews separated from committed workspace state
  const [dragPreview, setDragPreview] = useState(null);
  const [resizePreview, setResizePreview] = useState(null);

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" && typeof window.innerWidth === "number"
      ? window.innerWidth
      : 1280
  );
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window !== "undefined" && typeof window.innerHeight === "number"
      ? window.innerHeight
      : 900
  );
  const [canvasTopOffset, setCanvasTopOffset] = useState(140);

  const isMobile = viewportWidth < 768;
  const isTablet = !isMobile && (viewportWidth < 1024 || containerWidth < 1024);
  const isFreeform = !isMobile && !isTablet;

  useEffect(() => {
    const handleResize = () => {
      if (typeof window?.innerWidth === "number") {
        setViewportWidth(window.innerWidth);
      }
      if (typeof window?.innerHeight === "number") {
        setViewportHeight(window.innerHeight);
      }
      if (typeof containerRef.current?.getBoundingClientRect === "function") {
        const rectTop = containerRef.current.getBoundingClientRect().top;
        if (rectTop > 0) {
          setCanvasTopOffset(Math.round(rectTop));
        }
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!isFreeform) {
      activeInteractionCleanupRef.current?.({ cancel: true });
      setSelectedWidgetId(null);
    }
  }, [isFreeform]);

  // Measure container width & viewport top offset
  useEffect(() => {
    if (!containerRef.current) return;
    const updateBounds = () => {
      if (!containerRef.current) return;
      const w = containerRef.current.clientWidth;
      if (w > 0) setContainerWidth(w);
      if (typeof containerRef.current.getBoundingClientRect === "function") {
        const rectTop = containerRef.current.getBoundingClientRect().top;
        if (rectTop > 0) {
          setCanvasTopOffset(Math.round(rectTop));
        }
      }
    };
    updateBounds();
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [isEditMode, isFreeform, portalContainer]);

  const storageKey = useMemo(
    () => getWorkspaceStorageKeys(userId).v4Key,
    [userId]
  );

  // Account-scoped workspace persistence (cache-first localStorage + PostgreSQL revision sync)
  const {
    workspace,
    revision,
    syncStatus: layoutSaveStatus,
    syncError,
    conflict,
    commitWorkspaceNow,
    scheduleWorkspaceCommit,
    retrySync,
    resolveConflictUseRemote,
    resolveConflictKeepLocal,
    resetLayout: resetSyncedLayout,
  } = useWorkspaceLayout({
    userId,
    enableRemoteSync: Boolean(userId),
  });

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const containerWidthRef = useRef(containerWidth);
  containerWidthRef.current = containerWidth;

  const activeInteractionCleanupRef = useRef(null);
  const mountedUserKeyRef = useRef(storageKey);

  // Pure persistence wrapper (never invoked inside a React state updater)
  const persistWorkspaceNow = useCallback(
    (nextWorkspace, { announceSaved = false, syncImmediately = false } = {}) => {
      workspaceRef.current = nextWorkspace;
      const ok = commitWorkspaceNow(nextWorkspace, {
        announceSaved,
        syncImmediately,
      });
      if (!ok) {
        toast.error("Could not save workspace layout locally.");
      }
      return ok;
    },
    [commitWorkspaceNow]
  );

  const scheduleDebouncedSave = useCallback(
    (nextWorkspace) => {
      workspaceRef.current = nextWorkspace;
      scheduleWorkspaceCommit(nextWorkspace);
    },
    [scheduleWorkspaceCommit]
  );

  // Reset UI selection/edit state cleanly whenever authenticated user changes
  useEffect(() => {
    if (mountedUserKeyRef.current === storageKey) return;
    mountedUserKeyRef.current = storageKey;

    activeInteractionCleanupRef.current?.({ cancel: true });
    instanceElementCacheRef.current = { deps: null, entries: new Map() };
    setSelectedWidgetId(null);
    setConfiguringInstanceId(null);
    setPreviewConfig(null);
    setIsEditMode(false);
    setShowConflictDialog(false);
    setConfirmOverwriteRemote(false);
  }, [storageKey]);

  // Cancel active drag/resize listeners on unmount
  useEffect(() => {
    return () => {
      activeInteractionCleanupRef.current?.({ cancel: true });
    };
  }, []);

  const bringToFront = useCallback(
    (instanceId) => {
      const prevWorkspace = workspaceRef.current;
      const prev = prevWorkspace.instances;
      if (isAlreadyUniquelyOnTop(prev, instanceId)) return;
      const maxZ = getMaxZIndex(prev);
      const nextWorkspace = {
        ...prevWorkspace,
        instances: prev.map((inst) =>
          inst.id === instanceId
            ? { ...inst, layout: { ...inst.layout, zIndex: maxZ + 1 } }
            : inst
        ),
      };
      scheduleDebouncedSave(nextWorkspace);
    },
    [scheduleDebouncedSave]
  );

  // Create a brand new component instance of `type` (supports multiple instances up to `maxInstances`)
  const handleAddInstance = useCallback(
    (type) => {
      const prevWorkspace = workspaceRef.current;
      const widthLimit = containerWidthRef.current;
      const created = createComponentInstance(type, {
        existingInstances: prevWorkspace.instances,
        containerWidth: widthLimit,
      });
      if (!created) return null;

      const nextPos = findNearestFreePosition({
        targetX: created.layout.x,
        targetY: created.layout.y,
        width: created.layout.width,
        height: created.layout.height,
        otherWidgets: effectiveInstancesRef.current.filter((inst) => inst.visible),
        containerWidth: widthLimit,
      });
      const positioned = {
        ...created,
        layout: {
          ...created.layout,
          x: nextPos.x,
          y: nextPos.y,
          anchorX: computeAnchorX(nextPos.x, created.layout.width, widthLimit),
          referenceWidth: Math.round(widthLimit),
        },
      };

      const nextWorkspace = {
        ...prevWorkspace,
        instances: [...prevWorkspace.instances, positioned],
      };
      setSelectedWidgetId(positioned.id);
      persistWorkspaceNow(nextWorkspace);
      return positioned;
    },
    [persistWorkspaceNow]
  );

  // Hide or reveal an existing instance without deleting it
  const handleToggleVisibility = useCallback(
    (instanceId) => {
      const prevWorkspace = workspaceRef.current;
      const prev = prevWorkspace.instances;
      const target = prev.find((inst) => inst.id === instanceId);
      if (!target) return;

      const willBeVisible = !target.visible;
      const targetRect = getRect(target);
      let nextPos = { x: targetRect.x, y: targetRect.y };

      if (willBeVisible) {
        const widthLimit = containerWidthRef.current;
        const otherVisible = effectiveInstancesRef.current.filter(
          (inst) => inst.visible && inst.id !== instanceId
        );
        nextPos = findNearestFreePosition({
          targetX: targetRect.x || SNAP_GRID,
          targetY: targetRect.y || SNAP_GRID,
          width: targetRect.width,
          height: targetRect.height,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
        });
      }

      const nextWorkspace = {
        ...prevWorkspace,
        instances: prev.map((inst) =>
          inst.id === instanceId
            ? {
                ...inst,
                visible: willBeVisible,
                layout:
                  willBeVisible && (nextPos.x !== targetRect.x || nextPos.y !== targetRect.y)
                    ? {
                        ...inst.layout,
                        x: nextPos.x,
                        y: nextPos.y,
                        anchorX: computeAnchorX(
                          nextPos.x,
                          targetRect.width,
                          containerWidthRef.current
                        ),
                        referenceWidth: Math.round(containerWidthRef.current),
                      }
                    : { ...inst.layout, x: nextPos.x, y: nextPos.y },
              }
            : inst
        ),
      };
      persistWorkspaceNow(nextWorkspace);
    },
    [persistWorkspaceNow]
  );

  // Permanently remove an individual instance by ID
  const handleDeleteInstance = useCallback(
    (instanceId) => {
      activeInteractionCleanupRef.current?.({ cancel: true });
      const prevWorkspace = workspaceRef.current;
      const nextInstances = prevWorkspace.instances.filter((inst) => inst.id !== instanceId);
      if (nextInstances.length === prevWorkspace.instances.length) return;

      const nextWorkspace = {
        ...prevWorkspace,
        instances: nextInstances,
      };
      setSelectedWidgetId((curr) => (curr === instanceId ? null : curr));
      setConfiguringInstanceId((curr) => (curr === instanceId ? null : curr));
      setPreviewConfig((curr) => (curr?.instanceId === instanceId ? null : curr));
      persistWorkspaceNow(nextWorkspace);
    },
    [persistWorkspaceNow]
  );

  const handleOpenConfigure = useCallback((instanceId) => {
    setConfiguringInstanceId(instanceId);
    setPreviewConfig(null);
  }, []);

  const handleCloseConfigure = useCallback(() => {
    setConfiguringInstanceId(null);
    setPreviewConfig(null);
  }, []);

  const handlePreviewConfig = useCallback((instanceId, nextConfig) => {
    setPreviewConfig({ instanceId, config: nextConfig });
  }, []);

  const handleSaveInstanceConfig = useCallback(
    (instanceId, nextConfig) => {
      const prevWorkspace = workspaceRef.current;
      let didUpdate = false;
      const nextWorkspace = {
        ...prevWorkspace,
        instances: prevWorkspace.instances.map((inst) => {
          if (inst.id !== instanceId) return inst;
          didUpdate = true;
          const mergedNormalized = normalizeInstanceConfig(inst.type, {
            ...(inst.config || {}),
            ...(nextConfig || {}),
          });
          return {
            ...inst,
            config: mergedNormalized,
          };
        }),
      };

      setConfiguringInstanceId(null);
      setPreviewConfig(null);
      if (!didUpdate) return;

      persistWorkspaceNow(nextWorkspace);
      toast.success("Widget configuration saved");
    },
    [persistWorkspaceNow]
  );

  const handleResetLayout = useCallback(() => {
    setShowResetConfirm(true);
  }, []);

  const confirmResetLayout = useCallback(async () => {
    activeInteractionCleanupRef.current?.({ cancel: true });
    setSelectedWidgetId(null);
    setConfiguringInstanceId(null);
    setPreviewConfig(null);
    setShowResetConfirm(false);
    const result = await resetSyncedLayout();
    if (result?.conflict) {
      setShowConflictDialog(true);
      toast.error("Workspace changed elsewhere. Resolve conflict to finish resetting.");
    } else {
      toast.success("Workspace reset to default layout");
    }
  }, [resetSyncedLayout]);

  const handleLoadRemoteWorkspace = useCallback(async () => {
    setIsResolvingConflict(true);
    try {
      const res = await resolveConflictUseRemote();
      if (res?.ok) {
        setShowConflictDialog(false);
        setConfirmOverwriteRemote(false);
        toast.success("Loaded latest synced workspace");
      } else {
        toast.error("Could not load remote workspace");
      }
    } finally {
      setIsResolvingConflict(false);
    }
  }, [resolveConflictUseRemote]);

  const handleKeepLocalWorkspace = useCallback(async () => {
    if (!confirmOverwriteRemote) {
      setConfirmOverwriteRemote(true);
      return;
    }
    setIsResolvingConflict(true);
    try {
      const res = await resolveConflictKeepLocal();
      if (res?.ok) {
        setShowConflictDialog(false);
        setConfirmOverwriteRemote(false);
        toast.success("Local workspace synced");
      } else if (res?.conflict) {
        setConfirmOverwriteRemote(false);
        toast.error("Remote workspace changed again. Please review and try again.");
      } else {
        toast.error("Could not sync local workspace");
      }
    } finally {
      setIsResolvingConflict(false);
    }
  }, [confirmOverwriteRemote, resolveConflictKeepLocal]);

  // Fit or sort instances cleanly for active viewport without mutating saved wide coords
  const effectiveInstances = useMemo(() => {
    if (isFreeform) {
      return fitLayoutToContainer(
        workspace.instances,
        containerWidth,
        COMPONENT_REGISTRY,
        { referenceWidth: workspace.referenceWidth }
      );
    }
    return sortInstancesForResponsiveView(workspace.instances);
  }, [isFreeform, workspace.instances, workspace.referenceWidth, containerWidth]);

  const effectiveInstancesRef = useRef(effectiveInstances);
  effectiveInstancesRef.current = effectiveInstances;

  const handleKeyboardAdjustWidget = useCallback(
    (instanceId, { type, dx = 0, dy = 0, dw = 0, dh = 0 }) => {
      if (!isEditMode || !isFreeform) return;
      const baseInstances = effectiveInstancesRef.current;
      const targetWidget = baseInstances.find((inst) => inst.id === instanceId);
      if (!targetWidget) return;

      const rect = getRect(targetWidget);
      const otherVisible = baseInstances.filter(
        (inst) => inst.visible && inst.id !== instanceId
      );
      const widthLimit = containerWidthRef.current;
      const limits = getComponentLimits(targetWidget.type);
      let nextTargetLayout = null;

      if (type === "move") {
        const nextPos = findNearestFreePosition({
          targetX: Math.max(SNAP_GRID, rect.x + dx),
          targetY: Math.max(SNAP_GRID, rect.y + dy),
          width: rect.width,
          height: rect.height,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
        });
        nextTargetLayout =
          dx !== 0
            ? {
                x: nextPos.x,
                y: nextPos.y,
                anchorX: computeAnchorX(nextPos.x, rect.width, widthLimit),
                referenceWidth: Math.round(widthLimit),
              }
            : { x: nextPos.x, y: nextPos.y };
      } else {
        const constrained = constrainResize({
          targetWidget,
          intendedWidth: rect.width + dw,
          intendedHeight: rect.height + dh,
          otherWidgets: otherVisible,
          containerWidth: widthLimit,
          minWidth: limits.minWidth,
          maxWidth: limits.maxWidth,
          minHeight: limits.minHeight,
          maxHeight: limits.maxHeight,
        });
        nextTargetLayout =
          dw !== 0
            ? {
                width: constrained.width,
                height: constrained.height,
                anchorX: computeAnchorX(rect.x, constrained.width, widthLimit),
                referenceWidth: Math.round(widthLimit),
              }
            : {
                width: constrained.width,
                height: constrained.height,
              };
      }

      // Only update the adjusted instance on canonical state so derived responsive
      // coordinates of sibling instances are never persisted over saved layouts.
      const prevWorkspace = workspaceRef.current;
      const nextWorkspace = {
        ...prevWorkspace,
        instances: prevWorkspace.instances.map((inst) =>
          inst.id === instanceId
            ? { ...inst, layout: { ...inst.layout, ...nextTargetLayout } }
            : inst
        ),
      };
      scheduleDebouncedSave(nextWorkspace);
    },
    [isEditMode, isFreeform, scheduleDebouncedSave]
  );

  const handleSelectWidget = useCallback(
    (instanceId) => {
      setSelectedWidgetId(instanceId);
      bringToFront(instanceId);
    },
    [bringToFront]
  );

  // RAF-coalesced drag and drop with snapped-cell collision deduplication
  const handleDragStart = useCallback(
    (instanceId, e) => {
      if (!isEditMode || !isFreeform) return;
      e.preventDefault();
      e.stopPropagation();

      activeInteractionCleanupRef.current?.({ cancel: true });

      const currentInstances = effectiveInstancesRef.current;
      const targetWidget = currentInstances.find((inst) => inst.id === instanceId);
      if (!targetWidget) return;

      setSelectedWidgetId(instanceId);

      const startRect = getRect(targetWidget);
      const startPointerX = e.clientX;
      const startPointerY = e.clientY;
      const initialX = startRect.x;
      const initialY = startRect.y;
      const widgetW = startRect.width;
      const widgetH = startRect.height;
      const widthLimit = containerWidthRef.current;
      const maxVisualX = Math.max(SNAP_GRID, widthLimit - widgetW - SNAP_GRID);
      const otherVisible = currentInstances.filter(
        (inst) => inst.visible && inst.id !== instanceId
      );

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
        widgetId: instanceId,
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
          widgetId: instanceId,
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
        if (!finished) computeFrame();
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
        if (keyEvent.key === "Escape") handleCancel();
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

        const latestWorkspace = workspaceRef.current;
        const latestInstances = latestWorkspace.instances;
        const maxZ = getMaxZIndex(latestInstances);
        const alreadyTop = isAlreadyUniquelyOnTop(latestInstances, instanceId);

        const nextAnchorX = computeAnchorX(currentBestFreePos.x, widgetW, widthLimit);
        const nextRefWidth = Math.round(widthLimit);
        const nextWorkspace = {
          ...latestWorkspace,
          instances: latestInstances.map((inst) =>
            inst.id === instanceId
              ? {
                  ...inst,
                  layout: {
                    ...inst.layout,
                    x: currentBestFreePos.x,
                    y: currentBestFreePos.y,
                    anchorX: nextAnchorX,
                    referenceWidth: nextRefWidth,
                    zIndex: alreadyTop ? inst.layout.zIndex : maxZ + 1,
                  },
                }
              : inst
          ),
        };
        persistWorkspaceNow(nextWorkspace);
      };

      const cleanup = ({ cancel = false } = {}) => {
        if (cancel) handleCancel();
        else detach();
      };

      activeInteractionCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handleCancel);
      window.addEventListener("keydown", handleEscape);
    },
    [isEditMode, isFreeform, persistWorkspaceNow]
  );

  // RAF-coalesced widget resize with registry max/min bounds and directional collisions
  const handleResizeStart = useCallback(
    (instanceId, e) => {
      if (!isEditMode || !isFreeform) return;
      e.preventDefault();
      e.stopPropagation();

      activeInteractionCleanupRef.current?.({ cancel: true });

      const currentInstances = effectiveInstancesRef.current;
      const targetWidget = currentInstances.find((inst) => inst.id === instanceId);
      if (!targetWidget) return;

      setSelectedWidgetId(instanceId);

      const startRect = getRect(targetWidget);
      const startPointerX = e.clientX;
      const startPointerY = e.clientY;
      const initialW = startRect.width;
      const initialH = startRect.height;
      const limits = getComponentLimits(targetWidget.type);
      const widthLimit = containerWidthRef.current;
      const otherVisible = currentInstances.filter(
        (inst) => inst.visible && inst.id !== instanceId
      );

      let latestPointerX = startPointerX;
      let latestPointerY = startPointerY;
      let lastW = initialW;
      let lastH = initialH;
      let rafId = null;
      let finished = false;

      setResizePreview({
        widgetId: instanceId,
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
          minWidth: limits.minWidth,
          maxWidth: limits.maxWidth,
          minHeight: limits.minHeight,
          maxHeight: limits.maxHeight,
        });

        if (constrained.width === lastW && constrained.height === lastH) {
          return;
        }
        lastW = constrained.width;
        lastH = constrained.height;

        setResizePreview({
          widgetId: instanceId,
          size: { width: constrained.width, height: constrained.height },
        });
      };

      const flushFrame = () => {
        rafId = null;
        if (!finished) computeFrame();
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
        if (keyEvent.key === "Escape") handleCancel();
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

        const latestWorkspace = workspaceRef.current;
        const latestInstances = latestWorkspace.instances;
        const maxZ = getMaxZIndex(latestInstances);
        const alreadyTop = isAlreadyUniquelyOnTop(latestInstances, instanceId);

        const nextAnchorX = computeAnchorX(startRect.x, lastW, widthLimit);
        const nextRefWidth = Math.round(widthLimit);
        const nextWorkspace = {
          ...latestWorkspace,
          instances: latestInstances.map((inst) =>
            inst.id === instanceId
              ? {
                  ...inst,
                  layout: {
                    ...inst.layout,
                    width: lastW,
                    height: lastH,
                    anchorX: nextAnchorX,
                    referenceWidth: nextRefWidth,
                    zIndex: alreadyTop ? inst.layout.zIndex : maxZ + 1,
                  },
                }
              : inst
          ),
        };
        persistWorkspaceNow(nextWorkspace);
      };

      const cleanup = ({ cancel = false } = {}) => {
        if (cancel) handleCancel();
        else detach();
      };

      activeInteractionCleanupRef.current = cleanup;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handleCancel);
      window.addEventListener("keydown", handleEscape);
    },
    [isEditMode, isFreeform, persistWorkspaceNow]
  );

  // Dynamic canvas height: fits available viewport initially when editing, expands automatically for lower widgets/drag/resize
  const initialScreenCanvasHeight = Math.max(360, viewportHeight - canvasTopOffset - 24);
  const canvasHeight = useMemo(() => {
    const visible = effectiveInstances.filter((inst) => inst.visible);
    let maxY = 0;
    for (const inst of visible) {
      const r = getRect(inst);
      const bottom = (r.y || 0) + (r.height || 200);
      if (bottom > maxY) maxY = bottom;
    }

    if (dragPreview?.drop) {
      const dropBottom = (dragPreview.drop.y || 0) + (dragPreview.drop.height || 0);
      if (dropBottom > maxY) maxY = dropBottom;
      const draggedInst = visible.find((i) => i.id === dragPreview.widgetId);
      if (draggedInst && dragPreview.offset) {
        const dr = getRect(draggedInst);
        const visualBottom = (dr.y || 0) + (dragPreview.offset.y || 0) + (dr.height || 0);
        if (visualBottom > maxY) maxY = visualBottom;
      }
    }

    if (resizePreview?.size) {
      const resizedInst = visible.find((i) => i.id === resizePreview.widgetId);
      if (resizedInst) {
        const rr = getRect(resizedInst);
        const resizeBottom = (rr.y || 0) + (resizePreview.size.height || 0);
        if (resizeBottom > maxY) maxY = resizeBottom;
      }
    }

    if (isEditMode) {
      if (maxY === 0) return initialScreenCanvasHeight;
      const expansionPad = dragPreview || resizePreview ? 96 : 64;
      return Math.max(initialScreenCanvasHeight, maxY + expansionPad);
    }

    return maxY > 0 ? Math.max(240, maxY + 16) : 240;
  }, [effectiveInstances, dragPreview, resizePreview, isEditMode, initialScreenCanvasHeight]);

  const {
    sessionTitle,
    segments,
    commands,
    state,
    isPaused,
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

  const handleUpdateTitle = useCallback(
    (newTitle) => {
      const trimmed = newTitle?.trim();
      if (!trimmed) return;
      commands.setTitle(trimmed);
    },
    [commands]
  );

  const visibleInstances = useMemo(
    () => effectiveInstances.filter((inst) => inst.visible),
    [effectiveInstances]
  );

  const visibleInstanceSignature = visibleInstances
    .map((inst) => {
      const activeCfg =
        previewConfig && previewConfig.instanceId === inst.id
          ? previewConfig.config
          : inst.config || {};
      return `${inst.id}:${inst.type}:${JSON.stringify(activeCfg)}`;
    })
    .join("|");

  const configuringInstance = useMemo(
    () =>
      configuringInstanceId
        ? workspace.instances.find((inst) => inst.id === configuringInstanceId) || null
        : null,
    [configuringInstanceId, workspace.instances]
  );

  const handleSaveManual = useCallback(
    () =>
      persistWorkspaceNow(workspaceRef.current, {
        announceSaved: true,
        syncImmediately: true,
      }),
    [persistWorkspaceNow]
  );

  const handleSetEditMode = useCallback((nextVal) => {
    setIsEditMode(nextVal);
  }, []);

  // Cache per-instance React elements so adding, hiding, deleting, dragging, or resizing
  // one instance keeps sibling WorkspaceWidget `children` props referentially identical.
  const instanceElementCacheRef = useRef({ deps: null, entries: new Map() });

  const widgetContentById = useMemo(() => {
    const sharedDeps = [
      runtime,
      timerData,
      todos,
      onAddTodo,
      onUpdateTodoStatus,
      onDeleteTodo,
      notesProps,
      sessionReview,
      onDistractionToggle,
      navContext,
      handleStart,
      handleStop,
      handleReset,
      selectedDuration,
      setSelectedDuration,
      activeTaskTitle,
      activePauseReason,
      totalFocusSegments,
      completedFocusSegments,
      totalBreakSegments,
      completedBreakSegments,
      handleUpdateTitle,
    ];
    const prevCache = instanceElementCacheRef.current;
    const sharedUnchanged =
      Array.isArray(prevCache.deps) &&
      prevCache.deps.length === sharedDeps.length &&
      sharedDeps.every((d, i) => Object.is(d, prevCache.deps[i]));

    const nextEntries = new Map();
    const map = {};

    for (const inst of visibleInstances) {
      const effectiveConfig =
        previewConfig && previewConfig.instanceId === inst.id
          ? previewConfig.config
          : inst.config;
      const cached = sharedUnchanged ? prevCache.entries.get(inst.id) : null;
      if (
        cached &&
        cached.type === inst.type &&
        Object.is(cached.config, effectiveConfig)
      ) {
        map[inst.id] = cached.element;
        nextEntries.set(inst.id, cached);
      } else {
        const element = (
          <WidgetInstanceRenderer
            instance={inst}
            configOverride={effectiveConfig}
            runtime={runtime}
            timerData={timerData}
            todos={todos}
            onAddTodo={onAddTodo}
            onUpdateTodoStatus={onUpdateTodoStatus}
            onDeleteTodo={onDeleteTodo}
            notesProps={notesProps}
            sessionReview={sessionReview}
            onDistractionToggle={onDistractionToggle}
            navContext={navContext}
            handleStart={handleStart}
            handleStop={handleStop}
            handleReset={handleReset}
            selectedDuration={selectedDuration}
            setSelectedDuration={setSelectedDuration}
            activeTaskTitle={activeTaskTitle}
            activePauseReason={activePauseReason}
            totalFocusSegments={totalFocusSegments}
            completedFocusSegments={completedFocusSegments}
            totalBreakSegments={totalBreakSegments}
            completedBreakSegments={completedBreakSegments}
            onUpdateTitle={handleUpdateTitle}
          />
        );
        map[inst.id] = element;
        nextEntries.set(inst.id, {
          type: inst.type,
          config: effectiveConfig,
          element,
        });
      }
    }

    instanceElementCacheRef.current = { deps: sharedDeps, entries: nextEntries };
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visibleInstanceSignature,
    runtime,
    timerData,
    todos,
    notesProps,
    sessionReview,
    selectedDuration,
    activeTaskTitle,
    activePauseReason,
    totalFocusSegments,
    completedFocusSegments,
    totalBreakSegments,
    completedBreakSegments,
    handleUpdateTitle,
  ]);

  return (
    <div className="w-full px-3 sm:px-6 lg:px-8 py-4 flex flex-col motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      {/* Workspace Toolbar */}
      <WorkspaceToolbar
        isEditMode={isEditMode}
        setIsEditMode={handleSetEditMode}
        isFreeform={isFreeform}
        saveStatus={layoutSaveStatus}
        syncError={syncError}
        onRetrySync={retrySync}
        onOpenConflict={() => {
          setConfirmOverwriteRemote(false);
          setShowConflictDialog(true);
        }}
        instances={workspace.instances}
        onAddInstance={handleAddInstance}
        onToggleVisibility={handleToggleVisibility}
        onDeleteInstance={handleDeleteInstance}
        onConfigureInstance={handleOpenConfigure}
        onResetLayout={handleResetLayout}
        onSaveLayout={handleSaveManual}
      />

      {/* Mobile stacked / Tablet 2-col reading-order responsive grid */}
      {!isFreeform ? (
        <div
          ref={containerRef}
          className={
            isMobile
              ? "flex flex-col gap-3 w-full"
              : "grid grid-cols-1 md:grid-cols-2 gap-3 w-full"
          }
        >
          {visibleInstances.map((inst) => (
            <WorkspaceWidget
              key={inst.id}
              widget={inst}
              configOverride={
                previewConfig && previewConfig.instanceId === inst.id
                  ? previewConfig.config
                  : null
              }
              isEditMode={isEditMode}
              isSelected={false}
              isDragging={false}
              isMobile={isMobile}
              isStackedGrid={!isMobile}
              onSelect={NOOP}
              onDragStart={NOOP}
              onResizeStart={NOOP}
              onKeyboardAdjust={NOOP}
              onHide={handleToggleVisibility}
              onDelete={handleDeleteInstance}
              onConfigure={handleOpenConfigure}
            >
              {widgetContentById[inst.id]}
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

          {/* Render Visible Component Instances */}
          {visibleInstances.map((inst) => {
            const isDragging = dragPreview?.widgetId === inst.id;
            const isResizing = resizePreview?.widgetId === inst.id;
            return (
              <WorkspaceWidget
                key={inst.id}
                widget={inst}
                configOverride={
                  previewConfig && previewConfig.instanceId === inst.id
                    ? previewConfig.config
                    : null
                }
                isEditMode={isEditMode}
                isSelected={selectedWidgetId === inst.id}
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
                onHide={handleToggleVisibility}
                onDelete={handleDeleteInstance}
                onConfigure={handleOpenConfigure}
              >
                {widgetContentById[inst.id]}
              </WorkspaceWidget>
            );
          })}
        </div>
      )}

      <WidgetConfigDialog
        open={Boolean(configuringInstance)}
        instance={configuringInstance}
        portalContainer={portalContainer}
        onPreviewChange={handlePreviewConfig}
        onSave={handleSaveInstanceConfig}
        onClose={handleCloseConfigure}
      />

      <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <DialogContent container={portalContainer} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset workspace layout?</DialogTitle>
            <DialogDescription>
              Restore default component instances, visibility, and positions for Custom mode.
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

      <Dialog
        open={Boolean(conflict) && showConflictDialog}
        onOpenChange={(open) => {
          if (!isResolvingConflict) {
            setShowConflictDialog(open);
            if (!open) setConfirmOverwriteRemote(false);
          }
        }}
      >
        <DialogContent container={portalContainer} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Workspace sync conflict</DialogTitle>
            <DialogDescription>
              Your Custom Workspace was updated on another device or tab (revision{" "}
              {conflict?.serverRevision ?? "newer"} vs your local revision {revision}). Automatic
              syncing is paused so no changes are lost.
            </DialogDescription>
          </DialogHeader>

          {confirmOverwriteRemote && (
            <div className="rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-foreground">
              Keeping your local changes will replace the newer synced server version (revision{" "}
              {conflict?.serverRevision ?? "latest"}). Click again to confirm.
            </div>
          )}

          <DialogFooter className="flex flex-col sm:flex-row gap-2 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              disabled={isResolvingConflict}
              onClick={handleLoadRemoteWorkspace}
            >
              Load Remote Workspace
            </Button>
            <Button
              type="button"
              variant={confirmOverwriteRemote ? "destructive" : "default"}
              disabled={isResolvingConflict}
              onClick={handleKeepLocalWorkspace}
            >
              {confirmOverwriteRemote ? "Confirm Replace Remote" : "Keep My Local Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CustomWorkspace;
