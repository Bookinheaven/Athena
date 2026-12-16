import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { AlertTriangle, CheckCircle2, GitBranch } from "lucide-react";

/**
 * Confirmation dialog for explicit parent-child lifecycle transitions:
 * - "unfinished_subtasks": 409 UNFINISHED_SUBTASKS -> confirmCompleteChildren: true
 * - "active_subtasks": 409 ACTIVE_SUBTASKS -> cascadeCancel: true
 * - "ready_to_complete_parent": last active child completed -> complete parent?
 * - "reparent": attaching a leaf task under a root parent or detaching a child
 */
export default function TaskHierarchyConfirmDialog({
  prompt = null,
  isSubmitting = false,
  onCancel,
  onConfirm,
}) {
  if (!prompt) return null;

  let title = "Confirm Task Action";
  let description = "";
  let confirmLabel = "Confirm";
  let cancelLabel = "Cancel";
  let confirmVariant = "default";
  let Icon = AlertTriangle;
  let iconClass = "text-amber-400";

  if (prompt.kind === "unfinished_subtasks") {
    const count = Number(prompt.unfinishedChildrenCount || 0);
    title = "Complete Parent & Unfinished Subtasks?";
    description = `"${prompt.taskTitle || "This task"}" still has ${count} unfinished subtask${count === 1 ? "" : "s"}. Confirming will mark the parent task and those unfinished subtasks as completed together while preserving any already-completed subtasks.`;
    confirmLabel = "Complete All Subtasks";
  } else if (prompt.kind === "active_subtasks") {
    const count = Number(prompt.activeChildrenCount || 0);
    title = "Cancel Parent & Active Subtasks?";
    description = `Cancelling "${prompt.taskTitle || "this task"}" will also cancel ${count} active subtask${count === 1 ? "" : "s"} in the same transaction. Previously completed subtasks and historical focus sessions will remain preserved.`;
    confirmLabel = "Cancel Parent & Active Subtasks";
    confirmVariant = "destructive";
  } else if (prompt.kind === "ready_to_complete_parent") {
    title = "All Subtasks Completed";
    description = `Every active subtask under "${prompt.parentTitle || "this parent task"}" is now complete. Would you like to mark the parent task completed as well?`;
    confirmLabel = "Mark Parent Completed";
    cancelLabel = "Keep Parent Active";
    Icon = CheckCircle2;
    iconClass = "text-emerald-400";
  } else if (prompt.kind === "reparent") {
    title = prompt.targetParentTitle ? "Move Task Under Parent?" : "Detach Subtask?";
    description = prompt.targetParentTitle
      ? `Move "${prompt.taskTitle || "this task"}" under "${prompt.targetParentTitle}"? Existing occurrences, focus sessions, and schedule blocks will remain intact.`
      : `Detach "${prompt.taskTitle || "this task"}" into a standalone top-level task? Existing occurrences, focus sessions, and schedule blocks will remain intact.`;
    confirmLabel = prompt.targetParentTitle ? "Move Under Parent" : "Detach Subtask";
    Icon = GitBranch;
    iconClass = "text-primary";
  }

  return (
    <Dialog open={Boolean(prompt)} onOpenChange={(next) => !next && onCancel?.()}>
      <DialogContent className="sm:max-w-[440px] rounded-2xl border-border bg-card">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold flex items-center gap-2">
            <Icon className={`w-4 h-4 shrink-0 ${iconClass}`} />
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground pt-1">
            {description}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/50">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isSubmitting}
            onClick={onCancel}
            className="rounded-xl text-xs"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={confirmVariant}
            size="sm"
            disabled={isSubmitting}
            onClick={onConfirm}
            className="rounded-xl text-xs font-semibold"
          >
            {isSubmitting ? "Applying..." : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
