import { useState, useEffect, useRef } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Italic,
  Strikethrough,
  List,
  ListOrdered,
  Quote,
  Code,
  Heading2,
  Heading3,
  Undo2,
  Redo2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";

const UNLINKED_OPTION = "__none__";

export function normalizeInitialNoteContent(raw = "") {
  if (!raw || !raw.trim()) return "";
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    return raw;
  }
  return `<p>${raw
    .trim()
    .replace(/\n\n/g, "</p><p>")
    .replace(/\n/g, "<br />")}</p>`;
}

export function hasMeaningfulNoteContent(html = "") {
  if (!html) return false;
  if (/<img\b/i.test(html)) return true;
  const plain = html
    .replace(/<[^>]*>?/gm, "")
    .replace(/&nbsp;/g, " ")
    .trim();
  return plain.length > 0;
}

export function resolveNoteModalSubmitContent({
  isContentDirty,
  originalContent,
  editorHtml,
}) {
  if (!isContentDirty && originalContent) {
    return originalContent;
  }
  return editorHtml || "";
}

function extractLinkedId(value) {
  if (!value) return "";
  if (typeof value === "object") {
    return value._id || value.id ? String(value._id || value.id) : "";
  }
  return String(value);
}

const ModalEditorToolbar = ({ editor }) => {
  if (!editor) return null;

  const ToolButton = ({
    onClick,
    isActive = false,
    disabled = false,
    children,
    title,
  }) => (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={isActive}
      className={`p-1.5 rounded-md text-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        isActive
          ? "bg-primary/20 text-primary font-semibold"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );

  return (
    <div
      role="toolbar"
      aria-label="Formatting options"
      className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-border/60 bg-secondary/20"
    >
      <ToolButton
        onClick={() => editor.chain().focus().toggleBold().run()}
        isActive={editor.isActive("bold")}
        title="Bold"
      >
        <Bold className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleItalic().run()}
        isActive={editor.isActive("italic")}
        title="Italic"
      >
        <Italic className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleStrike().run()}
        isActive={editor.isActive("strike")}
        title="Strikethrough"
      >
        <Strikethrough className="w-3.5 h-3.5" />
      </ToolButton>
      <div className="w-px h-4 bg-border/60 mx-1" />
      <ToolButton
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        isActive={editor.isActive("heading", { level: 2 })}
        title="Heading 2"
      >
        <Heading2 className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        isActive={editor.isActive("heading", { level: 3 })}
        title="Heading 3"
      >
        <Heading3 className="w-3.5 h-3.5" />
      </ToolButton>
      <div className="w-px h-4 bg-border/60 mx-1" />
      <ToolButton
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        isActive={editor.isActive("bulletList")}
        title="Bullet List"
      >
        <List className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        isActive={editor.isActive("orderedList")}
        title="Numbered List"
      >
        <ListOrdered className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        isActive={editor.isActive("blockquote")}
        title="Quote"
      >
        <Quote className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        isActive={editor.isActive("codeBlock")}
        title="Code Block"
      >
        <Code className="w-3.5 h-3.5" />
      </ToolButton>
      <div className="w-px h-4 bg-border/60 mx-1" />
      <ToolButton
        onClick={() => editor.chain().focus().undo().run()}
        disabled={!editor.can().chain().focus().undo().run()}
        title="Undo"
      >
        <Undo2 className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().redo().run()}
        disabled={!editor.can().chain().focus().redo().run()}
        title="Redo"
      >
        <Redo2 className="w-3.5 h-3.5" />
      </ToolButton>
    </div>
  );
};

export default function NoteModal({
  open,
  onOpenChange,
  note = null,
  goals = [],
  tasks = [],
  defaultGoalId = null,
  defaultTaskId = null,
  onSave,
}) {
  const [title, setTitle] = useState("");
  const [contentHtml, setContentHtml] = useState("");
  const [goal, setGoal] = useState("");
  const [task, setTask] = useState("");
  const [pinned, setPinned] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState("");

  const isContentDirtyRef = useRef(false);
  const suppressUpdateRef = useRef(false);
  const imageExtension =
    typeof Image?.configure === "function"
      ? Image.configure({ allowBase64: true })
      : Image;

  const editor = useEditor({
    extensions: [
      StarterKit,
      imageExtension,
      Placeholder.configure({
        placeholder: PLACEHOLDERS.notes.content,
      }),
    ],
    content: "",
    editorProps: {
      attributes: {
        class:
          "prose dark:prose-invert prose-sm focus:outline-none min-h-[140px] max-w-none text-foreground px-3 py-2.5 leading-relaxed",
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      if (suppressUpdateRef.current) return;
      isContentDirtyRef.current = true;
      setContentHtml(activeEditor.getHTML());
    },
  });

  useEffect(() => {
    if (!open) return;

    setSaveError("");
    isContentDirtyRef.current = false;

    const initialHtml = note ? normalizeInitialNoteContent(note.content || "") : "";
    if (note) {
      setTitle(note.title || "");
      setContentHtml(initialHtml);
      setGoal(extractLinkedId(note.goal));
      setTask(extractLinkedId(note.task || note.taskId));
      setPinned(!!note.pinned);
    } else {
      setTitle("");
      setContentHtml("");
      setGoal(extractLinkedId(defaultGoalId));
      setTask(extractLinkedId(defaultTaskId));
      setPinned(false);
    }

    if (editor) {
      suppressUpdateRef.current = true;
      editor.commands.setContent(initialHtml);
      suppressUpdateRef.current = false;
    }
  }, [open, note, defaultGoalId, defaultTaskId, editor]);

  const hasContent = hasMeaningfulNoteContent(contentHtml);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!hasContent || isSubmitting) return;

    setSaveError("");
    setIsSubmitting(true);
    try {
      const formattedContent = resolveNoteModalSubmitContent({
        isContentDirty: isContentDirtyRef.current,
        originalContent: note?.content,
        editorHtml: editor ? editor.getHTML() : contentHtml,
      });

      const payload = {
        title: title.trim(),
        content: formattedContent,
        goal: goal || null,
        task: task || null,
        pinned,
      };

      await onSave(payload, note?._id || note?.id);
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to save note:", err);
      setSaveError(err?.message || "Failed to save note. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg p-6 bg-card border-border rounded-2xl shadow-lg">
        <DialogHeader className="space-y-1 text-left">
          <DialogTitle className="text-xl font-semibold text-card-foreground">
            {note ? "Edit Note" : "Create Note"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {note
              ? "Update your planning note or context."
              : "Capture ideas, references, or context for your work."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {/* Title */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Title
            </label>
            <Input
              autoFocus
              placeholder={PLACEHOLDERS.notes.optionalTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-10 rounded-xl"
            />
          </div>

          {/* Content */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Content <span className="text-destructive">*</span>
            </label>
            <div className="rounded-xl border border-input bg-background/40 overflow-hidden focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
              <ModalEditorToolbar editor={editor} />
              <div className="max-h-[240px] overflow-y-auto custom-scrollbar cursor-text">
                <EditorContent editor={editor} />
              </div>
            </div>
          </div>

          {/* Associations */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Linked Goal
              </label>
              <Select
                value={goal ? String(goal) : UNLINKED_OPTION}
                onValueChange={(next) =>
                  setGoal(next === UNLINKED_OPTION ? "" : next)
                }
              >
                <SelectTrigger className="w-full h-10 rounded-xl border-input bg-card text-foreground text-sm">
                  <SelectValue>
                    <span className="truncate">
                      {goals.find((g) => String(g._id || g.id) === String(goal))?.title ||
                        "None"}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start" className="max-h-60">
                  <SelectItem value={UNLINKED_OPTION}>None</SelectItem>
                  {goals.map((g) => {
                    const gid = String(g._id || g.id);
                    return (
                      <SelectItem key={gid} value={gid}>
                        {g.title}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Linked Task
              </label>
              <Select
                value={task ? String(task) : UNLINKED_OPTION}
                onValueChange={(next) =>
                  setTask(next === UNLINKED_OPTION ? "" : next)
                }
              >
                <SelectTrigger className="w-full h-10 rounded-xl border-input bg-card text-foreground text-sm">
                  <SelectValue>
                    <span className="truncate">
                      {tasks.find((t) => String(t._id || t.id) === String(task))?.title ||
                        "None"}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start" className="max-h-60">
                  <SelectItem value={UNLINKED_OPTION}>None</SelectItem>
                  {tasks.map((t) => {
                    const tid = String(t._id || t.id);
                    return (
                      <SelectItem key={tid} value={tid}>
                        {t.title}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Pin Toggle */}
          <div className="flex items-center pt-1">
            <label className="flex items-center gap-2.5 cursor-pointer select-none text-sm font-medium text-foreground">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="w-4 h-4 rounded border-border text-primary focus:ring-primary/50"
              />
              Pin to top
            </label>
          </div>

          {saveError && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {saveError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-4">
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
              disabled={!hasContent || isSubmitting}
              className="rounded-xl font-semibold px-5 shadow-xs"
            >
              {note ? "Save Changes" : "Create Note"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
