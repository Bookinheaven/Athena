import React, { useState } from "react";
import { GripVertical, X } from "lucide-react";

const WIDE_MOBILE_GRID_IDS = new Set(["task", "motivation"]);

export const WorkspaceWidget = React.memo(function WorkspaceWidget({
  widget,
  isEditMode,
  isSelected,
  isDragging,
  isResizing = false,
  dragOffset = null,
  resizePreview = null,
  isMobile,
  isStackedGrid = false,
  onSelect,
  onDragStart,
  onResizeStart,
  onKeyboardAdjust,
  onHide,
  children,
}) {
  const [isHovered, setIsHovered] = useState(false);

  if (isMobile || isStackedGrid) {
    const colSpanClass =
      isStackedGrid && WIDE_MOBILE_GRID_IDS.has(widget.id)
        ? "md:col-span-2"
        : "";
    return (
      <div
        data-widget-id={widget.id}
        className={`w-full rounded-2xl bg-card border border-border/80 shadow-xs overflow-hidden flex flex-col min-w-0 ${colSpanClass}`}
      >
        <div className="flex-1 overflow-y-auto min-h-0 max-h-[440px] custom-scrollbar p-1">
          {children}
        </div>
      </div>
    );
  }

  const isInteracting = isDragging || isResizing;
  const displayWidth = resizePreview ? resizePreview.width : widget.width;
  const displayHeight = resizePreview ? resizePreview.height : widget.height;
  const dragTransform =
    isDragging && dragOffset
      ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(1.01)`
      : isDragging
        ? "scale(1.01)"
        : undefined;

  const handleMoveKeyDown = (e) => {
    if (!isEditMode || !onKeyboardAdjust) return;
    const step = e.shiftKey ? 32 : 16;
    let dx = 0;
    let dy = 0;
    if (e.key === "ArrowLeft") dx = -step;
    else if (e.key === "ArrowRight") dx = step;
    else if (e.key === "ArrowUp") dy = -step;
    else if (e.key === "ArrowDown") dy = step;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onKeyboardAdjust(widget.id, { type: "move", dx, dy });
  };

  const handleResizeKeyDown = (e) => {
    if (!isEditMode || !onKeyboardAdjust) return;
    const step = e.shiftKey ? 32 : 16;
    let dw = 0;
    let dh = 0;
    if (e.key === "ArrowLeft") dw = -step;
    else if (e.key === "ArrowRight") dw = step;
    else if (e.key === "ArrowUp") dh = -step;
    else if (e.key === "ArrowDown") dh = step;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onKeyboardAdjust(widget.id, { type: "resize", dw, dh });
  };

  return (
    <div
      data-widget-id={widget.id}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onPointerDown={() => {
        if (isEditMode) onSelect?.(widget.id);
      }}
      style={{
        position: "absolute",
        left: `${widget.x}px`,
        top: `${widget.y}px`,
        width: `${displayWidth}px`,
        height: `${displayHeight}px`,
        transform: dragTransform,
        willChange: isDragging ? "transform" : isResizing ? "width, height" : undefined,
        zIndex: isInteracting ? 50 : isSelected ? 30 : widget.zIndex || 1,
        opacity: isDragging ? 0.65 : 1,
      }}
      className={`group rounded-2xl bg-card border overflow-hidden flex flex-col select-none ${
        isInteracting
          ? "transition-none shadow-lg"
          : "motion-safe:transition-[border-color,box-shadow,background-color,opacity] motion-safe:duration-150"
      } ${isDragging ? "pointer-events-none" : ""} ${
        isEditMode
          ? isSelected
            ? "border-primary ring-2 ring-primary/40 shadow-md"
            : "border-border hover:border-primary/40 shadow-xs"
          : "border-border/80 shadow-xs hover:border-border"
      }`}
    >
      {/* Floating controls in edit mode — remain reachable on touch & keyboard focus */}
      {isEditMode && (
        <div
          className={`absolute top-2 right-2 z-40 flex items-center gap-1 px-1.5 py-1 rounded-xl bg-popover/95 border border-border shadow-md motion-safe:transition-opacity motion-safe:duration-150 pointer-events-auto ${
            isSelected || isHovered
              ? "opacity-100"
              : "opacity-85 sm:opacity-70 focus-within:opacity-100 hover:opacity-100"
          }`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onPointerDown={(e) => onDragStart?.(widget.id, e)}
            onKeyDown={handleMoveKeyDown}
            aria-label={`Move ${widget.id} widget (use arrow keys)`}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-primary hover:bg-secondary cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
            title="Drag or use arrow keys to reposition widget"
          >
            <GripVertical size={13} className="shrink-0" />
            <span className="text-[10px] font-bold uppercase tracking-wider select-none">
              Drag
            </span>
          </button>

          <div className="w-px h-3 bg-border/50 mx-0.5" />

          <button
            type="button"
            aria-label={`Hide ${widget.id} widget`}
            onClick={(e) => {
              e.stopPropagation();
              onHide?.(widget.id);
            }}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
            title="Hide widget from canvas"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Widget content surface */}
      <div
        className="flex-1 overflow-y-auto min-h-0 custom-scrollbar select-text flex flex-col"
        onPointerDown={(e) => {
          e.stopPropagation();
          if (isEditMode) onSelect?.(widget.id);
        }}
      >
        {children}
      </div>

      {/* Resize corner in edit mode — enlarged touch hit area + keyboard support */}
      {isEditMode && (
        <button
          type="button"
          aria-label={`Resize ${widget.id} widget (use arrow keys)`}
          onPointerDown={(e) => onResizeStart?.(widget.id, e)}
          onKeyDown={handleResizeKeyDown}
          className={`absolute bottom-0.5 right-0.5 w-8 h-8 cursor-se-resize touch-none flex items-end justify-end p-2 text-primary/70 hover:text-primary z-40 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-br-xl motion-safe:transition-opacity ${
            isSelected || isHovered
              ? "opacity-100"
              : "opacity-80 sm:opacity-60 focus-visible:opacity-100 hover:opacity-100"
          }`}
          title="Drag or use arrow keys to resize widget"
        >
          <svg width="11" height="11" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="4" cy="8" r="1.2" />
            <circle cx="8" cy="4" r="1.2" />
          </svg>
        </button>
      )}
    </div>
  );
});

export default WorkspaceWidget;
