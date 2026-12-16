import { Plus, CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";

export default function TodayHeader({
  greeting,
  currentDate,
  onNewTask = null,
  onOpenCloseout = null,
}) {
  return (
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div className="space-y-1 min-w-0">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
          {greeting}
        </h1>
        <p className="text-sm font-medium text-muted-foreground">
          {currentDate}
        </p>
      </div>

      {(onNewTask || onOpenCloseout) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNewTask && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNewTask}
              className="h-9 px-3.5 rounded-xl text-xs font-medium gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              New Task
            </Button>
          )}
          {onOpenCloseout && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenCloseout}
              className="h-9 px-3.5 rounded-xl text-xs font-medium gap-1.5"
            >
              <CalendarCheck className="w-3.5 h-3.5 text-primary" />
              Wrap Up Today
            </Button>
          )}
        </div>
      )}
    </header>
  );
}
