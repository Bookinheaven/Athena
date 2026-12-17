import React, { useState } from "react";
import {
  SlidersHorizontal,
  Unlock,
  Plus,
  RotateCcw,
  Check,
} from "lucide-react";
import { WidgetPalette } from "./WidgetPalette.jsx";

export const WorkspaceToolbar = ({
  isEditMode,
  setIsEditMode,
  isFreeform = true,
  saveStatus = "idle",
  layout,
  onToggleWidget,
  onResetLayout,
  onSaveLayout,
}) => {
  const [showPalette, setShowPalette] = useState(false);

  return (
    <div className="w-full flex flex-wrap items-center justify-between gap-2 mb-4 px-2 select-none">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <SlidersHorizontal size={13} className="text-primary" />
          <span>Custom Workspace</span>
        </span>
        {isFreeform ? (
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border motion-safe:transition-colors ${
              isEditMode
                ? "bg-primary/10 border-primary/30 text-primary motion-safe:animate-pulse"
                : "bg-secondary/70 border-border/70 text-muted-foreground"
            }`}
          >
            {isEditMode ? "Editing Mode" : "Locked"}
          </span>
        ) : (
          <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold border bg-secondary/70 border-border/70 text-muted-foreground">
            Responsive Grid
          </span>
        )}
        {saveStatus === "error" && (
          <span
            role="status"
            className="text-[10px] px-2 py-0.5 rounded-full font-semibold border bg-destructive/10 border-destructive/30 text-destructive"
          >
            Save failed
          </span>
        )}
        {saveStatus === "saved" && (
          <span
            role="status"
            className="text-[10px] px-2 py-0.5 rounded-full font-semibold border bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
          >
            Layout saved
          </span>
        )}
      </div>

      <div className="relative flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowPalette((p) => !p)}
          aria-expanded={showPalette}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-secondary/80 hover:bg-secondary border border-border/70 text-xs font-bold text-foreground motion-safe:transition-all cursor-pointer motion-safe:active:scale-95"
        >
          <Plus size={13} />
          <span>Add Widget</span>
        </button>

        {showPalette && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setShowPalette(false)}
              aria-hidden="true"
            />
            <div className="absolute right-0 top-10 z-50">
              <WidgetPalette
                layout={layout}
                onToggleWidget={onToggleWidget}
                onClose={() => setShowPalette(false)}
              />
            </div>
          </>
        )}

        {isFreeform && (
          isEditMode ? (
            <>
              <button
                type="button"
                onClick={onResetLayout}
                aria-label="Reset to Default Layout"
                className="p-2 rounded-xl bg-secondary/70 hover:bg-secondary text-muted-foreground hover:text-foreground motion-safe:transition-colors border border-border/70 cursor-pointer"
                title="Reset to Default Layout"
              >
                <RotateCcw size={14} />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowPalette(false);
                  setIsEditMode(false);
                  if (onSaveLayout) onSaveLayout();
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold shadow-sm hover:opacity-90 motion-safe:transition-all motion-safe:active:scale-95 cursor-pointer"
              >
                <Check size={13} strokeWidth={2.5} />
                <span>Lock Layout</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditMode(true)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-secondary/70 hover:bg-secondary border border-border/70 text-xs font-bold text-muted-foreground hover:text-foreground motion-safe:transition-all motion-safe:active:scale-95 cursor-pointer"
            >
              <Unlock size={12} />
              <span>Edit Layout</span>
            </button>
          )
        )}
      </div>
    </div>
  );
};

export default WorkspaceToolbar;
