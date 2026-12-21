import { useRef } from "react";
import { Plus, Calendar, Clock, CheckSquare, Target, FileText, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";

const PRIMARY_CREATE_BY_TAB = {
  today: { label: "New Task", handlerKey: "onOpenCreateTask" },
  timeline: { label: "New Task", handlerKey: "onOpenCreateTask" },
  tasks: { label: "New Task", handlerKey: "onOpenCreateTask" },
  routines: { label: "New Routine", handlerKey: "onOpenCreateRoutine" },
  goals: { label: "New Goal", handlerKey: "onOpenCreateGoal" },
  notes: { label: "New Note", handlerKey: "onOpenCreateNote" },
};

export default function PlannerHeader({
  activeTab = "today",
  onTabChange,
  todayCount = 0,
  tasksCount = 0,
  routinesCount = undefined,
  goalsCount = 0,
  notesCount = 0,
  onOpenCreateTask,
  onOpenCreateGoal,
  onOpenCreateRoutine,
  onOpenCreateNote,
}) {
  const tabRefs = useRef({});

  const tabs = [
    {
      id: "today",
      label: "Today",
      icon: Calendar,
      count: todayCount,
    },
    {
      id: "timeline",
      label: "Timeline",
      icon: Clock,
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: CheckSquare,
      count: tasksCount,
    },
    {
      id: "routines",
      label: "Routines",
      icon: Repeat,
      count: routinesCount,
    },
    {
      id: "goals",
      label: "Goals",
      icon: Target,
      count: goalsCount,
    },
    {
      id: "notes",
      label: "Notes",
      icon: FileText,
      count: notesCount,
    },
  ];

  const createHandlers = {
    onOpenCreateTask,
    onOpenCreateRoutine,
    onOpenCreateGoal,
    onOpenCreateNote,
  };
  const primaryCreate =
    PRIMARY_CREATE_BY_TAB[activeTab] || PRIMARY_CREATE_BY_TAB.today;
  const handlePrimaryCreate =
    createHandlers[primaryCreate.handlerKey] || onOpenCreateTask;

  const handleTabKeyDown = (event, currentIndex) => {
    let targetIndex = null;
    if (event.key === "ArrowRight") {
      targetIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      targetIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = tabs.length - 1;
    }

    if (targetIndex === null) return;
    event.preventDefault();
    const targetTab = tabs[targetIndex];
    if (!targetTab) return;
    onTabChange?.(targetTab.id);
    tabRefs.current[targetTab.id]?.focus();
  };

  return (
    <div className="space-y-6">
      {/* Top row: Page title and contextual primary create action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Plan
          </h1>
          <p className="text-sm font-medium text-muted-foreground">
            Organize your goals, tasks, and today's work.
          </p>
        </div>

        <div className="flex items-center shrink-0">
          <Button
            size="sm"
            onClick={handlePrimaryCreate}
            className="rounded-xl font-semibold text-xs h-9 px-4 shadow-xs"
          >
            <Plus className="w-4 h-4 mr-1" /> {primaryCreate.label}
          </Button>
        </div>
      </div>

      {/* Primary view tabs */}
      <div
        role="tablist"
        aria-label="Planner sections"
        className="flex items-center gap-1.5 p-1 bg-secondary/40 rounded-xl w-full max-w-full sm:w-fit border border-border/40 overflow-x-auto"
      >
        {tabs.map((tab, index) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              id={`planner-tab-${tab.id}`}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`planner-panel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onTabChange?.(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg motion-safe:transition-all duration-200 ease-out motion-safe:active:scale-[0.98] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background cursor-pointer ${
                isActive
                  ? "bg-card text-foreground shadow-2xs font-semibold"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums ${
                    isActive
                      ? "bg-secondary text-foreground font-semibold"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
