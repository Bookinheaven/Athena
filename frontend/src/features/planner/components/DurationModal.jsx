import { useState, useEffect } from "react";
import { Play, Clock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";

export default function DurationModal({
  open,
  onOpenChange,
  tasksToStart = [],
  defaultDurationMinutes = 25,
  onConfirmStart,
}) {
  const initialMins =
    Number.isInteger(defaultDurationMinutes) &&
    defaultDurationMinutes >= 5 &&
    defaultDurationMinutes <= 240
      ? defaultDurationMinutes
      : 25;
  const [durationInput, setDurationInput] = useState(String(initialMins));
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    if (open) {
      setDurationInput(String(initialMins));
      setValidationError("");
    }
  }, [open, initialMins]);

  const trimmed = durationInput.trim();
  const parsedDuration = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : NaN;

  const handleStart = (e) => {
    e?.preventDefault?.();
    if (!Number.isInteger(parsedDuration) || parsedDuration < 5 || parsedDuration > 999) {
      setValidationError("Enter a whole number between 5 and 999 minutes.");
      return;
    }
    setValidationError("");
    onConfirmStart(parsedDuration, tasksToStart);
  };

  const isMultiple = tasksToStart.length > 1;
  const singleTask = tasksToStart[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md p-6 bg-card border-border rounded-2xl shadow-lg">
        <DialogHeader className="space-y-1.5 text-left">
          <DialogTitle className="text-xl font-semibold text-card-foreground">
            Start Focus Session
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {isMultiple
              ? `Focus on ${tasksToStart.length} selected tasks`
              : singleTask?.title
              ? `Focus on "${singleTask.title}"`
              : "Ready to enter deep focus"}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleStart} noValidate className="space-y-5 py-2">
          {/* Presets */}
          <div className="grid grid-cols-4 gap-2">
            {[15, 25, 45, 60].map((m) => {
              const isSelected = parsedDuration === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setDurationInput(String(m));
                    setValidationError("");
                  }}
                  aria-pressed={isSelected}
                  className={`py-3 px-2 rounded-xl text-center font-medium transition-all border cursor-pointer ${
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary shadow-xs font-semibold"
                      : "bg-secondary/40 text-foreground border-border hover:bg-secondary"
                  }`}
                >
                  <div className="text-base tabular-nums">{m}</div>
                  <div className="text-[10px] uppercase tracking-wider opacity-80">
                    min
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Duration Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="focus-duration-input"
              className="text-xs font-medium text-muted-foreground"
            >
              Custom Duration (5–999 minutes)
            </label>
            <div className="relative flex items-center">
              <Clock className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none" />
              <Input
                id="focus-duration-input"
                type="number"
                min={5}
                max={999}
                step={1}
                value={durationInput}
                onChange={(e) => {
                  setDurationInput(e.target.value);
                  setValidationError("");
                }}
                aria-invalid={Boolean(validationError)}
                className="pl-9 pr-12 h-10 rounded-xl tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="text-xs font-medium text-muted-foreground absolute right-3 pointer-events-none">
                min
              </span>
            </div>
            {validationError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {validationError}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="ghost"
              className="rounded-xl"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="gap-2 rounded-xl font-semibold px-5 shadow-xs"
            >
              <Play className="w-4 h-4 fill-current" />
              Start Focus
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
