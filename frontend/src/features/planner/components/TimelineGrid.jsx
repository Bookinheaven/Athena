import { useState, useRef, useMemo, useEffect } from "react";
import { Plus } from "lucide-react";
import toast from "react-hot-toast";
import ScheduleBlockItem from "./ScheduleBlockItem.jsx";
import { START_HOUR, END_HOUR, TOTAL_MINUTES } from "../hooks/useTimelineData.js";
import { getTodayProductDate } from "@/utils/dateUtils.js";

const HOURS = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i);
const HOUR_HEIGHT_PX = 72;

export function resolveTimelineDropPlacement({
  clientY,
  gridTop,
  gridHeight,
  selectedDate,
  durationMinutes = 60,
  blocks = [],
  excludeBlockId = null,
}) {
  if (!selectedDate || !Number.isFinite(gridHeight) || gridHeight <= 0) {
    return { valid: false, reason: "invalid_grid", message: "Invalid drop target." };
  }
  const safeDuration = Math.max(15, Math.min(TOTAL_MINUTES, Number(durationMinutes) || 60));
  const offsetY = clientY - gridTop;
  const ratio = Math.max(0, Math.min(1, offsetY / gridHeight));
  const rawMinutes = Math.round(ratio * TOTAL_MINUTES) + START_HOUR * 60;
  const rawSnapped = Math.floor(rawMinutes / 15) * 15;
  const maxStartMinutes = END_HOUR * 60 - safeDuration;
  const clampedStartMinutes = Math.max(START_HOUR * 60, Math.min(maxStartMinutes, rawSnapped));

  const [year, month, day] = selectedDate.split("-").map(Number);
  const startHour = Math.floor(clampedStartMinutes / 60);
  const startMin = clampedStartMinutes % 60;
  const startTime = new Date(year, month - 1, day, startHour, startMin, 0, 0);
  const endTime = new Date(startTime.getTime() + safeDuration * 60 * 1000);

  const startMs = startTime.getTime();
  const endMs = endTime.getTime();
  const overlaps = blocks.some((b) => {
    const bId = b?._id || b?.id;
    if (excludeBlockId && bId && String(bId) === String(excludeBlockId)) {
      return false;
    }
    const bStart = new Date(b.startTime).getTime();
    const bEnd = new Date(b.endTime).getTime();
    if (Number.isNaN(bStart) || Number.isNaN(bEnd)) return false;
    return startMs < bEnd && endMs > bStart;
  });

  if (overlaps) {
    return {
      valid: false,
      reason: "overlap",
      message: "This time overlaps an existing scheduled block.",
    };
  }

  return {
    valid: true,
    startTime,
    endTime,
    durationMinutes: safeDuration,
    startMinutes: clampedStartMinutes,
  };
}

function getCurrentTimelineMinute() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes() - START_HOUR * 60;
  return mins >= 0 && mins <= TOTAL_MINUTES ? mins : null;
}

export default function TimelineGrid({
  blocks = [],
  selectedDate,
  onCreateBlock,
  onUpdateBlock,
  onDeleteBlock,
  onEditBlock,
  onStartFocus,
  onEmptySlotClick,
}) {
  const gridRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [nowMinute, setNowMinute] = useState(getCurrentTimelineMinute);

  // Check if viewing today in user's local timezone to render current time line
  const isToday = useMemo(() => {
    return selectedDate === getTodayProductDate();
  }, [selectedDate]);

  // Initial scroll to current time or morning on mount
  useEffect(() => {
    if (scrollContainerRef.current) {
      const now = new Date();
      // Scroll to 1 hour before current time, or default 8 AM if earlier
      const targetHour = Math.max(START_HOUR, Math.min(END_HOUR - 4, (now.getHours() - 1) || 8));
      const targetScroll = ((targetHour - START_HOUR) / (END_HOUR - START_HOUR)) * scrollContainerRef.current.scrollHeight;
      scrollContainerRef.current.scrollTop = targetScroll;
    }
  }, []);

  useEffect(() => {
    const updateCurrentTime = () => {
      setNowMinute(getCurrentTimelineMinute());
    };
    updateCurrentTime();
    const interval = setInterval(updateCurrentTime, 60000);
    return () => clearInterval(interval);
  }, []);

  // Compute column layout for overlapping blocks using visual minutes on the day grid
  const positionedBlocks = useMemo(() => {
    if (!blocks.length) return [];

    // Parse each block's visual start and end minutes within the daily grid
    const parsedBlocks = blocks.map((block) => {
      const start = new Date(block.startTime);
      const end = new Date(block.endTime);
      const startMins = start.getHours() * 60 + start.getMinutes();
      const dur = block.durationMinutes || Math.max(15, Math.round((end - start) / (1000 * 60)));
      const endMins = startMins + dur;
      return {
        block,
        id: String(block._id || block.id || `${startMins}-${endMins}`),
        startMins,
        endMins,
      };
    });

    const minDayMins = START_HOUR * 60;
    const maxDayMins = END_HOUR * 60;
    const boundsById = new Map();
    for (const item of parsedBlocks) {
      let minBoundary = minDayMins;
      let maxBoundary = maxDayMins;
      for (const other of parsedBlocks) {
        if (other.id === item.id) continue;
        if (other.endMins <= item.startMins && other.endMins > minBoundary) {
          minBoundary = other.endMins;
        }
        if (other.startMins >= item.endMins && other.startMins < maxBoundary) {
          maxBoundary = other.startMins;
        }
      }
      boundsById.set(item.id, {
        minBoundaryMinutes: minBoundary,
        maxBoundaryMinutes: maxBoundary,
      });
    }

    // Sort blocks by visual start minutes
    const sorted = [...parsedBlocks].sort((a, b) => a.startMins - b.startMins);

    // Group into overlap clusters based on visual minute intervals
    const clusters = [];
    let currentCluster = [];
    let clusterEndMins = -Infinity;

    for (const item of sorted) {
      if (item.startMins < clusterEndMins) {
        currentCluster.push(item);
        clusterEndMins = Math.max(clusterEndMins, item.endMins);
      } else {
        if (currentCluster.length) {
          clusters.push(currentCluster);
        }
        currentCluster = [item];
        clusterEndMins = item.endMins;
      }
    }
    if (currentCluster.length) {
      clusters.push(currentCluster);
    }

    // Assign column index within each cluster
    const result = [];
    for (const cluster of clusters) {
      const columns = []; // array of end times for each column

      for (const item of cluster) {
        let assignedCol = -1;
        for (let i = 0; i < columns.length; i++) {
          if (columns[i] <= item.startMins) {
            assignedCol = i;
            columns[i] = item.endMins;
            break;
          }
        }

        if (assignedCol === -1) {
          assignedCol = columns.length;
          columns.push(item.endMins);
        }

        const bounds = boundsById.get(item.id);
        result.push({
          block: item.block,
          column: assignedCol,
          totalColumns: columns.length,
          minBoundaryMinutes: bounds?.minBoundaryMinutes ?? minDayMins,
          maxBoundaryMinutes: bounds?.maxBoundaryMinutes ?? maxDayMins,
        });
      }

      // Normalize totalColumns for all blocks in cluster
      const maxCols = columns.length;
      for (const resItem of result) {
        const resId = resItem.block._id || resItem.block.id;
        if (cluster.some((c) => (c.block._id || c.block.id) === resId)) {
          resItem.totalColumns = maxCols;
        }
      }
    }

    return result;
  }, [blocks]);

  // Drag over grid calculation (only updates state when snapped 15-min slot changes)
  const handleDragOver = (e) => {
    e.preventDefault();
    if (!gridRef.current) return;

    const rect = gridRef.current.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;

    const offsetY = e.clientY - rect.top;
    const ratio = Math.max(0, Math.min(1, offsetY / rect.height));

    const rawMinutes = Math.round(ratio * TOTAL_MINUTES) + START_HOUR * 60;
    const snappedMinutes = Math.max(
      START_HOUR * 60,
      Math.min(END_HOUR * 60 - 15, Math.floor(rawMinutes / 15) * 15)
    );
    const durationMinutes = Math.min(60, END_HOUR * 60 - snappedMinutes);

    setDragPreview((prev) => {
      if (
        prev &&
        prev.snappedMinutes === snappedMinutes &&
        prev.durationMinutes === durationMinutes
      ) {
        return prev;
      }

      const startMinutesInGrid = snappedMinutes - START_HOUR * 60;
      const topPercent = (startMinutesInGrid / TOTAL_MINUTES) * 100;
      const heightPercent = (durationMinutes / TOTAL_MINUTES) * 100;

      const hours = Math.floor(snappedMinutes / 60);
      const mins = snappedMinutes % 60;
      const timeLabel = `${hours.toString().padStart(2, "0")}:${mins
        .toString()
        .padStart(2, "0")}`;

      return {
        topPercent,
        heightPercent,
        timeLabel,
        snappedMinutes,
        durationMinutes,
      };
    });
  };

  const handleDragLeave = (e) => {
    if (gridRef.current && !gridRef.current.contains(e.relatedTarget)) {
      setDragPreview(null);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragPreview(null);
    if (!gridRef.current) return;

    const rawData = e.dataTransfer.getData("application/json");
    if (!rawData) return;

    try {
      const data = JSON.parse(rawData);
      const rect = gridRef.current.getBoundingClientRect();
      const placement = resolveTimelineDropPlacement({
        clientY: e.clientY,
        gridTop: rect.top,
        gridHeight: rect.height,
        selectedDate,
        durationMinutes: data.durationMinutes || 60,
        blocks,
        excludeBlockId: data.type === "move_block" ? data.blockId : null,
      });

      if (!placement.valid) {
        toast.error(placement.message || "Cannot schedule at this time.");
        return;
      }

      const { startTime, endTime } = placement;

      if (data.type === "new_task") {
        onCreateBlock({
          taskId: data.taskId,
          startTime,
          endTime,
          date: selectedDate,
        });
      } else if (data.type === "new_routine") {
        onCreateBlock({
          routineOccurrenceId: data.routineOccurrenceId,
          startTime,
          endTime,
          date: selectedDate,
        });
      } else if (data.type === "move_block") {
        onUpdateBlock(data.blockId, {
          startTime,
          endTime,
          durationMinutes: placement.durationMinutes,
          date: selectedDate,
        });
      }
    } catch (err) {
      console.error("Drop parsing error:", err);
    }
  };

  const handleGridClick = (e) => {
    if (!gridRef.current) return;
    const rect = gridRef.current.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const offsetY = e.clientY - rect.top;
    const ratio = Math.max(0, Math.min(1, offsetY / rect.height));
    const rawMinutes = Math.round(ratio * TOTAL_MINUTES) + START_HOUR * 60;
    const snappedMinutes = Math.max(
      START_HOUR * 60,
      Math.min(END_HOUR * 60 - 15, Math.floor(rawMinutes / 15) * 15)
    );

    if (onEmptySlotClick) {
      onEmptySlotClick(snappedMinutes);
    }
  };

  const handleGridKeyDown = (e) => {
    if (e.target !== gridRef.current) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (onEmptySlotClick) {
        onEmptySlotClick(Math.max(START_HOUR * 60, 9 * 60));
      }
    }
  };

  return (
    <div className="flex flex-col flex-1 bg-card border border-border rounded-2xl p-4 overflow-hidden h-[620px] sm:h-[680px] shadow-xs">
      <div
        ref={scrollContainerRef}
        className="flex-1 relative overflow-y-auto overflow-x-hidden custom-scrollbar pr-1 focus:outline-none"
      >
        {/* Exact-height content canvas (72px/hr) so 45–60m blocks render comfortably without vertical text clipping */}
        <div
          className="flex relative w-full"
          style={{ height: `${(END_HOUR - START_HOUR) * HOUR_HEIGHT_PX}px` }}
        >
          {/* Left Column: Hour labels */}
          <div className="w-16 shrink-0 relative select-none">
            {HOURS.map((hour, idx) => {
              const formattedHour =
                hour === 0 || hour === 24
                  ? "12 AM"
                  : hour < 12
                  ? `${hour} AM`
                  : hour === 12
                  ? "12 PM"
                  : `${hour - 12} PM`;

              const translateClass =
                idx === 0
                  ? "translate-y-0"
                  : idx === HOURS.length - 1
                  ? "-translate-y-full"
                  : "-translate-y-1/2";

              return (
                <div
                  key={hour}
                  style={{ top: `${(idx / (HOURS.length - 1)) * 100}%` }}
                  className={`absolute right-3 ${translateClass} text-[11px] font-mono font-medium text-muted-foreground whitespace-nowrap tabular-nums`}
                >
                  {formattedHour}
                </div>
              );
            })}
          </div>

          {/* Right Column: Interactive Grid Container */}
          <div
            ref={gridRef}
            role="region"
            tabIndex={0}
            aria-label="Timeline schedule grid. Click a time slot or press Enter to schedule."
            onClick={handleGridClick}
            onKeyDown={handleGridKeyDown}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="timeline-grid-container flex-1 relative border-l border-border/70 h-full cursor-pointer select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40 rounded-r-xl"
          >
            {/* Hour grid lines & 30-minute dashed guides */}
            {HOURS.map((hour, idx) => (
              <div
                key={hour}
                style={{ top: `${(idx / (HOURS.length - 1)) * 100}%` }}
                className="absolute left-0 right-0 border-t border-border/45 pointer-events-none"
              >
                {idx < HOURS.length - 1 && (
                  <div
                    style={{ marginTop: `${HOUR_HEIGHT_PX / 2}px` }}
                    className="w-full border-t border-border/20 border-dashed pointer-events-none"
                  />
                )}
              </div>
            ))}

            {/* Current time indicator line (kept underneath all schedule blocks) */}
            {isToday && nowMinute !== null && (
              <div
                data-testid="timeline-now-indicator"
                style={{ top: `${(nowMinute / TOTAL_MINUTES) * 100}%` }}
                className="absolute left-0 right-0 z-[5] flex items-center pointer-events-none"
              >
                <div className="w-2.5 h-2.5 rounded-full bg-primary -ml-1.25 shadow-xs motion-safe:animate-pulse" />
                <div className="flex-1 border-t-2 border-primary/80" />
              </div>
            )}

            {/* Drag & Drop Hover Preview */}
            {dragPreview && (
              <div
                style={{
                  top: `${dragPreview.topPercent}%`,
                  height: `${dragPreview.heightPercent}%`,
                }}
                className="absolute left-2 right-2 z-20 rounded-xl border-2 border-dashed border-primary bg-primary/10 flex items-center justify-center pointer-events-none"
              >
                <span className="text-xs font-semibold text-primary font-mono bg-background/95 px-2.5 py-0.5 rounded-md shadow-xs border border-border">
                  {dragPreview.timeLabel} (Drop to schedule)
                </span>
              </div>
            )}

            {/* Schedule Blocks */}
            {positionedBlocks.map(({ block, column, totalColumns, minBoundaryMinutes, maxBoundaryMinutes }) => (
              <ScheduleBlockItem
                key={block._id || block.id}
                block={block}
                column={column}
                totalColumns={totalColumns}
                minBoundaryMinutes={minBoundaryMinutes}
                maxBoundaryMinutes={maxBoundaryMinutes}
                onStartFocus={onStartFocus}
                onUpdateBlock={onUpdateBlock}
                onDeleteBlock={onDeleteBlock}
                onEditBlock={onEditBlock}
              />
            ))}

            {/* Empty State Callout when no blocks scheduled */}
            {blocks.length === 0 && !dragPreview && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                <div className="max-w-xs space-y-2 p-5 rounded-2xl bg-card/90 border border-border shadow-xs">
                  <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
                    <Plus className="w-4 h-4" />
                  </div>
                  <p className="text-xs font-semibold text-foreground">
                    Nothing scheduled yet
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Drag tasks from the queue on the right, or click any time slot to schedule work.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
