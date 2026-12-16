import { useMemo, useEffect, useRef } from "react";
import {
  Repeat,
  Plus,
  Search,
  AlertCircle,
  Archive,
  Play,
  Pause,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Skeleton } from "@/components/ui/skeleton.jsx";
import RoutineCard from "./RoutineCard.jsx";
import RoutineModal from "./RoutineModal.jsx";
import RoutineDeleteModal from "./RoutineDeleteModal.jsx";
import { useRoutinesData } from "../hooks/useRoutinesData.js";

const ROUTINE_FILTER_TABS = [
  { id: "active", label: "Active", countKey: "active", icon: Play },
  { id: "paused", label: "Paused", countKey: "paused", icon: Pause },
  { id: "archived", label: "Archived", countKey: "archived", icon: Archive },
  { id: "all", label: "All", countKey: "total", icon: null },
];

function getEmptyFilterCopy(activeFilter) {
  if (activeFilter === "active") {
    return {
      title: "No active routines",
      description:
        "You don't have any active routines right now. Resume a paused routine or create a new one.",
      fallbackLabel: "View All Routines",
      fallbackFilter: "all",
    };
  }
  if (activeFilter === "paused") {
    return {
      title: "No paused routines",
      description:
        "Paused routines appear here when you temporarily take a break from a recurring schedule.",
      fallbackLabel: "View Active Routines",
      fallbackFilter: "active",
    };
  }
  if (activeFilter === "archived") {
    return {
      title: "No archived routines",
      description:
        "Archived routines are stored here so your historical routine stats stay intact.",
      fallbackLabel: "View Active Routines",
      fallbackFilter: "active",
    };
  }
  return {
    title: "No routines available",
    description: "Create a routine or adjust your active filter.",
    fallbackLabel: "Reset Filter",
    fallbackFilter: "active",
  };
}

export default function RoutinesView({
  goals = [],
  createRoutineTrigger = 0,
  activeFilter: controlledFilter,
  onActiveFilterChange,
  searchQuery: controlledSearch,
  onSearchQueryChange,
}) {
  const {
    routines,
    filteredRoutines,
    stats,
    isLoading,
    isError,
    activeFilter,
    setActiveFilter,
    searchQuery,
    setSearchQuery,
    isModalOpen,
    setIsModalOpen,
    editingRoutine,
    routineToDelete,
    setRoutineToDelete,
    isDeleting,
    loadRoutines,
    openCreateRoutine,
    openEditRoutine,
    saveRoutine,
    toggleRoutineStatus,
    archiveRoutine,
    confirmDeleteRoutine,
  } = useRoutinesData({
    goals,
    activeFilter: controlledFilter,
    onActiveFilterChange,
    searchQuery: controlledSearch,
    onSearchQueryChange,
  });

  const lastCreateTriggerRef = useRef(createRoutineTrigger);
  useEffect(() => {
    if (createRoutineTrigger > lastCreateTriggerRef.current) {
      lastCreateTriggerRef.current = createRoutineTrigger;
      openCreateRoutine();
    } else {
      lastCreateTriggerRef.current = createRoutineTrigger;
    }
  }, [createRoutineTrigger, openCreateRoutine]);

  const goalsById = useMemo(() => {
    const map = new Map();
    for (const g of goals) {
      const id = g?._id || g?.id;
      if (id) map.set(String(id), g);
    }
    return map;
  }, [goals]);

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-sm">
          <h3 className="text-base font-semibold text-foreground">
            Failed to load routines
          </h3>
          <p className="text-xs text-muted-foreground">
            An error occurred while fetching your routines. Please verify your connection and try again.
          </p>
        </div>
        <Button
          onClick={() => loadRoutines({ force: true })}
          variant="outline"
          size="sm"
          className="rounded-xl font-medium text-xs"
        >
          Try Again
        </Button>
      </div>
    );
  }

  const filterEmptyCopy = getEmptyFilterCopy(activeFilter);

  return (
    <div className="space-y-6">
      {/* View Header & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Status Filter Pills */}
        <div className="flex items-center gap-1 p-1 bg-secondary/40 rounded-xl border border-border/50 w-full sm:w-fit overflow-x-auto max-w-full">
          {ROUTINE_FILTER_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeFilter === tab.id;
            const count = stats?.[tab.countKey] ?? 0;

            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setActiveFilter(tab.id)}
                className={`px-3 py-1.5 text-xs rounded-lg font-medium motion-safe:transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isSelected
                    ? "bg-card text-foreground shadow-2xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {Icon && <Icon className="w-3 h-3 shrink-0" />}
                <span>{tab.label}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-secondary font-mono tabular-nums">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="flex items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search routines, steps, goals..."
              aria-label="Search routines"
              className="pl-8.5 pr-8 rounded-xl border-border bg-background text-xs h-9 focus-visible:ring-primary/20"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear routine search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Routine Cards Grid or Loading/Empty States */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
        </div>
      ) : filteredRoutines.length > 0 ? (
        <div
          data-testid="routines-list-scroll"
          className="max-h-[calc(100vh-var(--titlebar-height,0px)-18rem)] min-h-[220px] overflow-y-auto custom-scrollbar p-0.5 pr-1.5"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-1">
            {filteredRoutines.map((routine) => {
              const rawGoalId = routine.goalId || routine.goal;
              const goalIdStr =
                rawGoalId && typeof rawGoalId === "object"
                  ? rawGoalId._id || rawGoalId.id
                  : rawGoalId;
              const linkedGoal = goalIdStr
                ? goalsById.get(String(goalIdStr)) ||
                  (typeof rawGoalId === "object" ? rawGoalId : null)
                : null;
              return (
                <RoutineCard
                  key={routine.id || routine._id}
                  routine={routine}
                  linkedGoal={linkedGoal}
                  onEdit={openEditRoutine}
                  onToggleStatus={toggleRoutineStatus}
                  onArchive={archiveRoutine}
                  onDelete={setRoutineToDelete}
                />
              );
            })}
          </div>
        </div>
      ) : routines.length === 0 && !searchQuery.trim() && (activeFilter === "active" || activeFilter === "all") ? (
        /* Zero routines hero empty state */
        <div className="rounded-2xl border border-dashed border-border/80 p-8 sm:p-12 text-center space-y-5 bg-card/40">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto shadow-inner">
            <Repeat className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="text-lg font-semibold text-foreground tracking-tight">
              Build lasting daily routines
            </h3>
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
              Routines help automate recurring habits and checklists — from morning rituals to evening reviews. Create your first routine to get started.
            </p>
          </div>
          <Button
            onClick={openCreateRoutine}
            className="rounded-xl font-semibold text-xs h-9 px-5 shadow-xs"
          >
            <Plus className="w-4 h-4 mr-1.5" /> Create Routine
          </Button>
        </div>
      ) : searchQuery.trim() ? (
        /* Search empty state */
        <div className="rounded-2xl border border-dashed border-border/60 p-8 text-center space-y-3 bg-secondary/10">
          <div className="w-10 h-10 rounded-xl bg-secondary text-muted-foreground flex items-center justify-center mx-auto">
            <Search className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-foreground">
              No matching routines
            </h4>
            <p className="text-xs text-muted-foreground">
              No routines, steps, or linked goals matched "{searchQuery.trim()}"
              {activeFilter !== "all" ? ` in ${activeFilter}` : ""}.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSearchQuery("")}
              className="rounded-xl text-xs h-8"
            >
              Clear Search
            </Button>
            {activeFilter !== "all" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setActiveFilter("all")}
                className="rounded-xl text-xs h-8"
              >
                Search All Routines
              </Button>
            )}
          </div>
        </div>
      ) : (
        /* Filter-specific empty state */
        <div className="rounded-2xl border border-dashed border-border/60 p-8 text-center space-y-3 bg-secondary/10">
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-foreground">
              {filterEmptyCopy.title}
            </h4>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              {filterEmptyCopy.description}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {routines.length > 0 && activeFilter !== filterEmptyCopy.fallbackFilter && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setActiveFilter(filterEmptyCopy.fallbackFilter)}
                className="rounded-xl text-xs h-8"
              >
                {filterEmptyCopy.fallbackLabel}
              </Button>
            )}
            <Button
              size="sm"
              onClick={openCreateRoutine}
              className="rounded-xl text-xs h-8 gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Create Routine
            </Button>
          </div>
        </div>
      )}

      {/* Routine Modal (Create / Edit) */}
      <RoutineModal
        open={isModalOpen}
        onOpenChange={setIsModalOpen}
        routine={editingRoutine}
        goals={goals}
        onSave={saveRoutine}
      />

      {/* Delete Confirmation Modal */}
      <RoutineDeleteModal
        open={!!routineToDelete}
        onOpenChange={(open) => !open && setRoutineToDelete(null)}
        routine={routineToDelete}
        onConfirm={confirmDeleteRoutine}
        isDeleting={isDeleting}
      />
    </div>
  );
}
