import React from "react";
import { Plus, Eye, EyeOff, Trash2, Settings2 } from "lucide-react";
import { COMPONENT_REGISTRY, getComponentDefinition } from "./componentRegistry.js";

export const WidgetPalette = ({
  instances = [],
  onAddInstance,
  onToggleVisibility,
  onDeleteInstance,
  onConfigureInstance,
  onClose,
}) => {
  const countByType = new Map();
  for (const inst of instances) {
    countByType.set(inst.type, (countByType.get(inst.type) || 0) + 1);
  }

  const typeInstanceNumbers = new Map();
  const numberedInstances = instances.map((inst) => {
    const seq = (typeInstanceNumbers.get(inst.type) || 0) + 1;
    typeInstanceNumbers.set(inst.type, seq);
    return { inst, seq, totalOfType: countByType.get(inst.type) || 1 };
  });

  return (
    <div className="p-4 bg-popover border border-border rounded-2xl shadow-lg w-80 sm:w-96 max-h-[80vh] overflow-y-auto custom-scrollbar select-none space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-border/40">
        <h4 className="text-xs font-black uppercase tracking-wider text-foreground">
          Component Library
        </h4>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-muted-foreground hover:text-foreground font-bold cursor-pointer"
        >
          Close
        </button>
      </div>

      {/* Add new component instance */}
      <div className="space-y-1.5">
        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-0.5">
          Add Component
        </p>
        {Object.values(COMPONENT_REGISTRY).map((def) => {
          const Icon = def.icon;
          const count = countByType.get(def.type) || 0;
          const maxReached = count >= def.maxInstances;

          return (
            <div
              key={def.type}
              className="w-full flex items-center justify-between p-2.5 rounded-2xl border border-border/40 bg-background/70 gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="p-1.5 rounded-xl bg-primary/10 text-primary shrink-0">
                  <Icon size={15} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-bold truncate text-foreground">
                      {def.title}
                    </p>
                    <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                      {count}/{def.maxInstances}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {def.description}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={maxReached}
                onClick={() => onAddInstance?.(def.type)}
                aria-label={`Add ${def.title}`}
                className={`shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border motion-safe:transition-colors ${
                  maxReached
                    ? "bg-secondary/50 border-border/40 text-muted-foreground cursor-not-allowed opacity-60"
                    : "bg-primary text-primary-foreground border-primary hover:opacity-90 cursor-pointer"
                }`}
                title={
                  maxReached
                    ? `Maximum ${def.maxInstances} instances reached`
                    : `Add ${def.title}`
                }
              >
                {maxReached ? (
                  <span>Max</span>
                ) : (
                  <>
                    <Plus size={12} />
                    <span>Add</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Manage placed instances */}
      {numberedInstances.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border/40">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-0.5">
            Placed Instances ({numberedInstances.length})
          </p>
          {numberedInstances.map(({ inst, seq, totalOfType }) => {
            const def = getComponentDefinition(inst.type);
            const Icon = def?.icon;
            const label =
              totalOfType > 1
                ? `${def?.title || inst.type} #${seq}`
                : def?.title || inst.type;

            return (
              <div
                key={inst.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-border/40 bg-secondary/25"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {Icon && (
                    <Icon
                      size={13}
                      className={inst.visible ? "text-primary shrink-0" : "text-muted-foreground shrink-0"}
                    />
                  )}
                  <span
                    className={`text-xs font-medium truncate ${
                      inst.visible ? "text-foreground" : "text-muted-foreground line-through"
                    }`}
                  >
                    {label}
                  </span>
                  {!inst.visible && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-semibold shrink-0">
                      Hidden
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {typeof onConfigureInstance === "function" && (
                    <button
                      type="button"
                      onClick={() => {
                        onConfigureInstance(inst.id);
                        onClose?.();
                      }}
                      aria-label={`Configure ${label}`}
                      title="Configure instance"
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer motion-safe:transition-colors"
                    >
                      <Settings2 size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleVisibility?.(inst.id)}
                    aria-label={`${inst.visible ? "Hide" : "Show"} ${label}`}
                    title={inst.visible ? "Hide instance" : "Show instance"}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer motion-safe:transition-colors"
                  >
                    {inst.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteInstance?.(inst.id)}
                    aria-label={`Delete ${label}`}
                    title="Delete instance"
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer motion-safe:transition-colors"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default WidgetPalette;
