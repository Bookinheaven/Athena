import React, { useState, useEffect, useCallback } from "react";
import {
  ArrowLeft,
  Maximize,
  Minimize,
  Flame,
  ListTodo,
  Settings,
  Quote,
  NotebookPen,
  AlertCircle,
  Loader2,
  CheckCircle,
  AlertTriangle,
  ChevronDown,
  Check,
  Sparkles,
  Minimize2,
  SlidersHorizontal,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import streakService from "@services/streakService";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { APP_CONFIG } from "@/config/branding";

const WORKSPACE_MODES = [
  {
    id: "standard",
    name: "Standard",
    description: `${APP_CONFIG.shortName}'s recommended workspace`,
    icon: Sparkles,
  },
  {
    id: "zen",
    name: "Zen",
    description: "Timer and current work only",
    icon: Minimize2,
  },
  {
    id: "custom",
    name: "Custom",
    description: "Arrange the workspace yourself",
    icon: SlidersHorizontal,
  },
];

export function getMsUntilNextMinute(now = new Date()) {
  return Math.max(1, (60 - now.getSeconds()) * 1000 - now.getMilliseconds());
}

export const FocusHeader = React.memo(function FocusHeader({
  isDeepFocus,
  toggleDeepFocus,
  workspaceMode = "standard",
  setWorkspaceMode,
  toggleQuotes,
  showQuotes,
  activeDrawers,
  toggleDrawer,
  isRunning,
  isPaused,
  isIdle,
  saveStatus,
  todoCount = { completed: 0, total: 0 },
  portalContainer,
  onRequestExitConfirm,
}) {
  const navigate = useNavigate();
  const [time, setTime] = useState(() => new Date());
  const [streakNo, setStreakNo] = useState(0);

  useEffect(() => {
    let timeoutId = null;
    let cancelled = false;

    const scheduleNextMinute = () => {
      if (cancelled) return;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      const now = new Date();
      timeoutId = setTimeout(() => {
        if (cancelled) return;
        setTime(new Date());
        scheduleNextMinute();
      }, getMsUntilNextMinute(now));
    };

    const syncClock = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      setTime(new Date());
      scheduleNextMinute();
    };

    scheduleNextMinute();
    document.addEventListener("visibilitychange", syncClock);
    window.addEventListener("focus", syncClock);
    window.addEventListener("pageshow", syncClock);

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      document.removeEventListener("visibilitychange", syncClock);
      window.removeEventListener("focus", syncClock);
      window.removeEventListener("pageshow", syncClock);
    };
  }, []);

  const updateStreak = useCallback(async () => {
    try {
      const streak = await streakService.fetchStreakDetails("currentStreak");
      if (streak && streak.currentStreak !== undefined) {
        setStreakNo(streak.currentStreak);
      }
    } catch (err) {
      console.error("Failed to fetch streak:", err);
    }
  }, []);

  useEffect(() => {
    updateStreak();
    const interval = setInterval(updateStreak, 60000);
    return () => clearInterval(interval);
  }, [updateStreak]);

  const handleBack = () => {
    if (isRunning) {
      if (typeof onRequestExitConfirm === "function") {
        onRequestExitConfirm(() => navigate(-1));
        return;
      }
      if (!window.confirm("You have an active Focus session running. Leave page?")) {
        return;
      }
    }
    navigate(-1);
  };

  return (
    <header className="w-full flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3.5 border-b border-border/70 bg-background/95 sticky top-0 z-30 motion-safe:transition-colors select-none">
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Exit Focus Workspace"
          className="p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary/60 motion-safe:transition-colors cursor-pointer"
          title="Exit Focus Workspace"
        >
          <ArrowLeft size={18} />
        </button>

        <div
          className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-warning/10 border border-warning/25 text-warning cursor-default"
          title={`Current Streak: ${streakNo} days`}
        >
          <Flame size={15} className="motion-safe:animate-flame" />
          <span className="text-xs font-black tabular-nums tracking-wide">
            {streakNo}d
          </span>
        </div>

        <button
          type="button"
          onClick={toggleDeepFocus}
          aria-label={isDeepFocus ? "Exit Fullscreen" : "Enter Fullscreen"}
          aria-pressed={isDeepFocus}
          className={`p-2 rounded-xl motion-safe:transition-colors cursor-pointer ${
            isDeepFocus
              ? "text-primary bg-primary/15 hover:bg-primary/25"
              : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
          }`}
          title={isDeepFocus ? "Exit Fullscreen (F11)" : "Enter Fullscreen (F11)"}
        >
          {isDeepFocus ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div className="text-sm sm:text-lg font-black tracking-wider text-foreground tabular-nums select-none">
          {time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>

        <div className="hidden sm:inline-block w-px h-4 bg-border/70" />

        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-secondary/70 hover:bg-secondary border border-border/70 text-xs font-bold text-foreground motion-safe:transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring select-none"
            aria-label="Select Focus Mode"
          >
            {(() => {
              const current = WORKSPACE_MODES.find((m) => m.id === workspaceMode) || WORKSPACE_MODES[0];
              const Icon = current.icon;
              return (
                <>
                  <Icon size={13} className="text-primary" />
                  <span>{current.name}</span>
                  <ChevronDown size={12} className="text-muted-foreground ml-0.5" />
                </>
              );
            })()}
          </DropdownMenuTrigger>

          <DropdownMenuContent
            container={portalContainer}
            align="center"
            sideOffset={8}
            className="w-64 p-1.5 bg-popover border border-border shadow-lg rounded-xl select-none"
          >
            <div className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground select-none">
              Focus Workspace
            </div>
            <DropdownMenuSeparator className="my-1 border-border/40" />

            {WORKSPACE_MODES.map((mode) => {
              const isSelected = workspaceMode === mode.id;
              const Icon = mode.icon;
              return (
                <DropdownMenuItem
                  key={mode.id}
                  onClick={() => setWorkspaceMode(mode.id)}
                  className={`flex items-start gap-2.5 p-2 rounded-xl cursor-pointer transition-all ${
                    isSelected
                      ? "bg-primary/10 text-primary font-bold"
                      : "hover:bg-secondary/70 text-foreground"
                  }`}
                >
                  <div
                    className={`p-1.5 rounded-lg mt-0.5 shrink-0 ${
                      isSelected
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "bg-secondary text-muted-foreground"
                    }`}
                  >
                    <Icon size={14} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold leading-none">
                        {mode.name}
                      </span>
                      {isSelected && (
                        <Check size={13} className="text-primary shrink-0 ml-1" />
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground font-normal mt-1 leading-snug">
                      {mode.description}
                    </p>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex items-center gap-1 sm:gap-1.5">
        {saveStatus && saveStatus !== "idle" && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border mr-0.5 sm:mr-1 shrink-0 ${
              saveStatus === "saving"
                ? "bg-info/10 border-info/30 text-info"
                : saveStatus === "error"
                ? "bg-destructive/10 border-destructive/30 text-destructive"
                : "bg-success/10 border-success/30 text-success"
            }`}
          >
            {saveStatus === "saving" && <Loader2 size={11} className="motion-safe:animate-spin" />}
            {saveStatus === "saved" && <CheckCircle size={11} />}
            {saveStatus === "error" && <AlertTriangle size={11} />}
            <span>{saveStatus === "saving" ? "Syncing" : saveStatus === "error" ? "Sync Failed" : "Synced"}</span>
          </div>
        )}

        {workspaceMode !== "custom" && (
          <>
            <button
              type="button"
              onClick={toggleQuotes}
              aria-label="Toggle Inspiration Quote"
              aria-pressed={showQuotes}
              className={`p-2 rounded-xl motion-safe:transition-colors cursor-pointer ${
                showQuotes
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
              }`}
              title="Toggle Inspiration Quote"
            >
              <Quote size={18} />
            </button>

            <button
              type="button"
              onClick={() => toggleDrawer("todos")}
              aria-label="Tasks & Checklist"
              aria-pressed={Boolean(activeDrawers.todos)}
              className={`relative p-2 rounded-xl motion-safe:transition-colors cursor-pointer ${
                activeDrawers.todos
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
              }`}
              title="Tasks & Checklist"
            >
              <ListTodo size={18} />
              {todoCount.total > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full text-[9px] font-black bg-primary text-primary-foreground border border-background">
                  {todoCount.completed}/{todoCount.total}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => toggleDrawer("notes")}
              aria-label="Focus Notes"
              aria-pressed={Boolean(activeDrawers.notes)}
              className={`p-2 rounded-xl motion-safe:transition-colors cursor-pointer ${
                activeDrawers.notes
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
              }`}
              title="Focus Notes"
            >
              <NotebookPen size={18} />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => toggleDrawer("distraction")}
          aria-label="Log Distraction"
          aria-pressed={Boolean(activeDrawers.distraction)}
          className="p-2 rounded-xl text-muted-foreground hover:text-warning hover:bg-secondary/60 motion-safe:transition-colors cursor-pointer"
          title="Log Distraction"
        >
          <AlertCircle size={18} />
        </button>

        <button
          type="button"
          onClick={() => toggleDrawer("settings")}
          aria-label="Focus Settings"
          aria-pressed={Boolean(activeDrawers.settings)}
          className={`p-2 rounded-xl motion-safe:transition-colors cursor-pointer ${
            activeDrawers.settings
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
          }`}
          title="Focus Settings"
        >
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
});

export default FocusHeader;
