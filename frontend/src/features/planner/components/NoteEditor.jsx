import { useState, useEffect, useCallback, useRef } from "react";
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
  Pin,
  Trash2,
  Check,
  Loader2,
  AlertCircle,
  Tag,
  Target,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Separator } from "@/components/ui/separator.jsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";

function ContextLinkMenu({
  label,
  sectionTitle,
  emptyLabel,
  selectedId,
  selectedTitle,
  items,
  icon,
  menuWidthClass = "w-64",
  triggerMaxWidthClass = "max-w-[210px]",
  onSelect,
}) {
  const Icon = icon;
  const isSelected = Boolean(selectedId);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={selectedTitle || emptyLabel}
        className={`flex items-center gap-1.5 h-8 px-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer select-none ${triggerMaxWidthClass} ${
          isSelected
            ? "bg-primary/10 border-primary/30 text-primary font-semibold hover:bg-primary/15"
            : "bg-card border-border text-foreground hover:bg-secondary/60"
        }`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{selectedTitle || emptyLabel}</span>
        <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={`${menuWidthClass} p-1.5 bg-popover/95 backdrop-blur-xl border border-border/80 shadow-xl rounded-2xl`}
      >
        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {sectionTitle}
        </div>
        <DropdownMenuItem
          onClick={() => onSelect("")}
          className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
            !isSelected
              ? "bg-accent font-semibold text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <span>{emptyLabel}</span>
          {!isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
        </DropdownMenuItem>
        {items.length > 0 && (
          <>
            <DropdownMenuSeparator className="my-1 border-border/40" />
            <div className="max-h-56 overflow-y-auto custom-scrollbar space-y-0.5">
              {items.map((item) => {
                const itemId = String(item._id || item.id);
                const active = String(selectedId || "") === itemId;
                return (
                  <DropdownMenuItem
                    key={itemId}
                    onClick={() => onSelect(itemId)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                      active
                        ? "bg-accent font-semibold text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span className="truncate">{item.title}</span>
                    {active && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </DropdownMenuItem>
                );
              })}
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const EditorToolbar = ({ editor }) => {
  if (!editor) return null;

  const ToolButton = ({ onClick, isActive = false, disabled = false, children, title }) => (
    <Button
      type="button"
      variant={isActive ? "secondary" : "ghost"}
      size="icon-xs"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={isActive}
      className={`h-7 w-7 rounded-lg transition-colors cursor-pointer ${
        isActive
          ? "bg-primary/15 text-primary hover:bg-primary/20"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      }`}
    >
      {children}
    </Button>
  );

  return (
    <div
      role="toolbar"
      aria-label="Formatting options"
      className="flex flex-wrap items-center gap-0.5"
    >
      <ToolButton
        onClick={() => editor.chain().focus().toggleBold().run()}
        isActive={editor.isActive("bold")}
        title="Bold (Ctrl+B)"
      >
        <Bold className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().toggleItalic().run()}
        isActive={editor.isActive("italic")}
        title="Italic (Ctrl+I)"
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

      <Separator orientation="vertical" className="h-4 mx-1.5" />

      <ToolButton
        onClick={() =>
          editor.chain().focus().toggleHeading({ level: 2 }).run()
        }
        isActive={editor.isActive("heading", { level: 2 })}
        title="Heading 2"
      >
        <Heading2 className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() =>
          editor.chain().focus().toggleHeading({ level: 3 }).run()
        }
        isActive={editor.isActive("heading", { level: 3 })}
        title="Heading 3"
      >
        <Heading3 className="w-3.5 h-3.5" />
      </ToolButton>

      <Separator orientation="vertical" className="h-4 mx-1.5" />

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

      <Separator orientation="vertical" className="h-4 mx-1.5" />

      <ToolButton
        onClick={() => editor.chain().focus().undo().run()}
        disabled={!editor.can().chain().focus().undo().run()}
        title="Undo (Ctrl+Z)"
      >
        <Undo2 className="w-3.5 h-3.5" />
      </ToolButton>
      <ToolButton
        onClick={() => editor.chain().focus().redo().run()}
        disabled={!editor.can().chain().focus().redo().run()}
        title="Redo (Ctrl+Shift+Z)"
      >
        <Redo2 className="w-3.5 h-3.5" />
      </ToolButton>
    </div>
  );
};

export function countNoteWords(html = "") {
  if (!html) return 0;
  const plain = html
    .replace(/<[^>]*>?/gm, " ")
    .replace(/&nbsp;/g, " ")
    .trim();
  if (!plain) return 0;
  return plain.split(/\s+/).length;
}

export function buildNoteSavePayload(title, content) {
  return {
    title: typeof title === "string" ? title.trim() : "",
    content: content ?? "",
  };
}

export default function NoteEditor({
  note,
  goals = [],
  tasks = [],
  onUpdateNote,
  onDeleteNote,
}) {
  const [title, setTitle] = useState(note?.title || "");
  const [saveStatus, setSaveStatus] = useState("saved"); // 'saved' | 'saving' | 'unsaved' | 'error'
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const debounceTimer = useRef(null);
  const noteId = note?._id || note?.id;

  const titleRef = useRef(title);
  const noteIdRef = useRef(noteId);
  const noteContentRef = useRef(note?.content || "");
  const isDirtyRef = useRef(false);
  const lastSyncedNoteIdRef = useRef(null);

  titleRef.current = title;
  noteIdRef.current = noteId;
  noteContentRef.current = note?.content || "";

  const performSave = useCallback(
    async (newTitle, newContent, targetNoteId = noteIdRef.current) => {
      if (!targetNoteId) return;
      isDirtyRef.current = false;
      if (noteIdRef.current === targetNoteId) {
        setSaveStatus("saving");
      }
      try {
        await onUpdateNote(
          buildNoteSavePayload(newTitle, newContent),
          targetNoteId
        );
        if (noteIdRef.current === targetNoteId && !isDirtyRef.current) {
          setSaveStatus("saved");
        }
      } catch (err) {
        console.error("Failed to auto-save note:", err);
        if (noteIdRef.current === targetNoteId) {
          setSaveStatus("error");
        }
      }
    },
    [onUpdateNote]
  );

  const performSaveRef = useRef(performSave);
  performSaveRef.current = performSave;

  const editor = useEditor({
    extensions: [
      StarterKit,
      Image,
      Placeholder.configure({
        placeholder: PLACEHOLDERS.notes.content,
      }),
    ],
    content: note?.content || "",
    editorProps: {
      attributes: {
        class:
          "prose dark:prose-invert prose-sm focus:outline-none min-h-[360px] max-w-none text-foreground py-2 leading-relaxed",
      },
    },
    onUpdate: ({ editor: activeEditor }) => {
      isDirtyRef.current = true;
      setSaveStatus("unsaved");
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      const targetId = noteIdRef.current;
      debounceTimer.current = setTimeout(() => {
        performSaveRef.current(titleRef.current, activeEditor.getHTML(), targetId);
      }, 1000);
    },
  });

  const editorRef = useRef(editor);
  const titleInputRef = useRef(null);
  editorRef.current = editor;

  const autoResizeTitle = useCallback(() => {
    const el = titleInputRef.current;
    if (!el || !el.style) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useEffect(() => {
    autoResizeTitle();
  }, [title, noteId, autoResizeTitle]);

  // Flush pending unsaved edits when switching away from a note or unmounting
  useEffect(() => {
    const activeNoteId = noteId;
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
      if (isDirtyRef.current && activeNoteId) {
        const currentHtml = editorRef.current
          ? editorRef.current.getHTML()
          : noteContentRef.current;
        performSaveRef.current(titleRef.current, currentHtml, activeNoteId);
      }
    };
  }, [noteId]);

  // Sync editor only when switching to a different noteId (once editor is ready)
  useEffect(() => {
    if (!editor) return;
    if (lastSyncedNoteIdRef.current === noteId) {
      return;
    }
    lastSyncedNoteIdRef.current = noteId;
    isDirtyRef.current = false;
    const nextTitle = note?.title || "";
    titleRef.current = nextTitle;
    setTitle(nextTitle);
    setSaveStatus("saved");
    setShowDeleteConfirm(false);
    if (note) {
      const incoming = note.content || "";
      if (editor.getHTML() !== incoming) {
        editor.commands.setContent(incoming);
      }
    }
  }, [noteId, editor, note]);

  const handleTitleChange = (e) => {
    const newTitle = e.target.value;
    titleRef.current = newTitle;
    isDirtyRef.current = true;
    setTitle(newTitle);
    setSaveStatus("unsaved");
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const targetId = noteIdRef.current;
    debounceTimer.current = setTimeout(() => {
      const currentHtml = editorRef.current
        ? editorRef.current.getHTML()
        : noteContentRef.current;
      performSaveRef.current(titleRef.current, currentHtml, targetId);
    }, 1000);
  };

  const handleTitleBlur = () => {
    if (isDirtyRef.current || saveStatus === "unsaved") {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
      const currentHtml = editorRef.current
        ? editorRef.current.getHTML()
        : noteContentRef.current;
      performSaveRef.current(titleRef.current, currentHtml, noteIdRef.current);
    }
  };

  const handlePinToggle = async () => {
    try {
      await onUpdateNote({ pinned: !note.pinned }, noteId);
    } catch (err) {
      console.error("Failed to toggle pin:", err);
      setSaveStatus("error");
    }
  };

  const handleGoalLinkChange = async (nextGoalId) => {
    setSaveStatus("saving");
    try {
      await onUpdateNote({ goal: nextGoalId || null }, noteId);
      setSaveStatus("saved");
    } catch (err) {
      console.error("Failed to update linked goal:", err);
      setSaveStatus("error");
    }
  };

  const handleTaskLinkChange = async (nextTaskId) => {
    setSaveStatus("saving");
    try {
      await onUpdateNote({ task: nextTaskId || null }, noteId);
      setSaveStatus("saved");
    } catch (err) {
      console.error("Failed to update linked task:", err);
      setSaveStatus("error");
    }
  };

  const handleRetrySave = () => {
    const currentHtml = editorRef.current
      ? editorRef.current.getHTML()
      : noteContentRef.current;
    performSave(titleRef.current, currentHtml, noteIdRef.current);
  };

  const currentGoalId =
    typeof note.goal === "object" ? note.goal?._id || "" : note.goal || "";
  const currentTaskId =
    typeof note.task === "object"
      ? note.task?._id || ""
      : note.task || note.taskId || "";
  const selectedGoal = goals.find(
    (g) => String(g._id || g.id) === String(currentGoalId)
  );
  const selectedTask = tasks.find(
    (t) => String(t._id || t.id) === String(currentTaskId)
  );
  const currentHtml = editor ? editor.getHTML() : note.content || "";
  const wordCount = countNoteWords(currentHtml);

  return (
    <div className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden flex flex-col h-full min-h-[540px]">
      {/* Top Header Bar: Pin, Context Links, Save Status & Delete */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 sm:px-6 py-3 border-b border-border/60 bg-muted/20">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Button
            type="button"
            variant={note.pinned ? "secondary" : "outline"}
            size="sm"
            onClick={handlePinToggle}
            aria-pressed={Boolean(note.pinned)}
            aria-label={note.pinned ? "Unpin note" : "Pin note"}
            className={`h-8 px-2.5 rounded-xl text-xs font-medium gap-1.5 ${
              note.pinned
                ? "bg-primary/10 text-primary border-primary/25 hover:bg-primary/15"
                : "bg-card border-border text-foreground hover:bg-secondary/60"
            }`}
            title={note.pinned ? "Unpin note" : "Pin note to top"}
          >
            <Pin className={`w-3.5 h-3.5 ${note.pinned ? "fill-current" : ""}`} />
            <span>{note.pinned ? "Pinned" : "Pin"}</span>
          </Button>

          {/* Interactive Goal Link (modern DropdownMenu matching Tasks Filter/Sort) */}
          <ContextLinkMenu
            label="Linked goal"
            sectionTitle="Link Goal"
            emptyLabel="No goal"
            selectedId={currentGoalId ? String(currentGoalId) : ""}
            selectedTitle={selectedGoal ? selectedGoal.title : ""}
            items={goals}
            icon={Target}
            menuWidthClass="w-64"
            triggerMaxWidthClass="max-w-[195px]"
            onSelect={handleGoalLinkChange}
          />

          {/* Interactive Task Link (modern DropdownMenu matching Tasks Filter/Sort) */}
          <ContextLinkMenu
            label="Linked task"
            sectionTitle="Link Task"
            emptyLabel="No task"
            selectedId={currentTaskId ? String(currentTaskId) : ""}
            selectedTitle={selectedTask ? selectedTask.title : ""}
            items={tasks}
            icon={Tag}
            menuWidthClass="w-72"
            triggerMaxWidthClass="max-w-[230px]"
            onSelect={handleTaskLinkChange}
          />
        </div>

        {/* Save Status & Actions */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            aria-live="polite"
            className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 select-none"
          >
            {saveStatus === "saving" && (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                <span>Saving...</span>
              </>
            )}
            {saveStatus === "saved" && (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span className="text-muted-foreground">Saved</span>
              </>
            )}
            {saveStatus === "unsaved" && (
              <span className="text-amber-500">Unsaved</span>
            )}
            {saveStatus === "error" && (
              <span className="inline-flex items-center gap-1.5 text-destructive">
                <AlertCircle className="w-3.5 h-3.5" />
                <span>Save failed</span>
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  onClick={handleRetrySave}
                  className="h-auto p-0 text-xs text-destructive underline font-semibold hover:opacity-80 cursor-pointer"
                >
                  Retry
                </Button>
              </span>
            )}
          </div>

          <Separator orientation="vertical" className="h-4" />

          {/* Delete Action */}
          {showDeleteConfirm ? (
            <div className="flex items-center gap-1.5 bg-destructive/10 border border-destructive/25 px-2 py-1 rounded-lg">
              <span className="text-xs text-destructive font-medium">
                Delete?
              </span>
              <Button
                size="sm"
                variant="destructive"
                className="h-6 px-2 text-xs rounded-md font-semibold"
                onClick={() => onDeleteNote(noteId)}
              >
                Yes
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-xs rounded-md"
                onClick={() => setShowDeleteConfirm(false)}
              >
                No
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              aria-label="Delete note"
              className="h-7 px-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
              title="Delete note"
              onClick={() => setShowDeleteConfirm(true)}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Docked Formatting Toolbar */}
      <div className="px-5 sm:px-6 py-2 border-b border-border/50 bg-card">
        <EditorToolbar editor={editor} />
      </div>

      {/* Writing Surface */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            editor?.chain().focus().run();
          }
        }}
        className="px-6 sm:px-8 pt-6 pb-8 flex-1 flex flex-col space-y-4 cursor-text"
      >
        {/* Auto-wrapping Document Title */}
        <textarea
          ref={titleInputRef}
          rows={1}
          aria-label="Note title"
          placeholder={PLACEHOLDERS.notes.title}
          value={title}
          onChange={handleTitleChange}
          onBlur={handleTitleBlur}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editor?.chain().focus().run();
            }
          }}
          className="w-full bg-transparent border-0 p-0 text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-snug placeholder:text-muted-foreground/45 resize-none overflow-hidden focus:outline-none focus-visible:outline-none"
        />

        {/* Rich Text Editor Body */}
        <div
          onClick={() => editor?.chain().focus().run()}
          className="flex-1 min-h-[320px] cursor-text"
        >
          <EditorContent editor={editor} />
        </div>
      </div>

      {/* Subtle Document Footer */}
      <div className="px-6 py-2.5 border-t border-border/40 bg-muted/10 flex items-center justify-between text-[11px] text-muted-foreground">
        <span>
          {wordCount} {wordCount === 1 ? "word" : "words"}
        </span>
        {(note.updatedAt || note.createdAt) && (
          <span>
            Updated {new Date(note.updatedAt || note.createdAt).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        )}
      </div>
    </div>
  );
}
