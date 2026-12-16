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
  ImagePlus,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Separator } from "@/components/ui/separator.jsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";

export const MAX_NOTE_IMAGE_BYTES = 2 * 1024 * 1024;
const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
]);

export function validateNoteImageSource(rawSrc = "") {
  const trimmed = typeof rawSrc === "string" ? rawSrc.trim() : "";
  if (!trimmed) {
    return { valid: false, error: "Enter an image URL or upload an image file." };
  }
  if (/^data:/i.test(trimmed)) {
    if (
      /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
    ) {
      return { valid: true, src: trimmed };
    }
    return {
      valid: false,
      error: "Only PNG, JPEG, GIF, or WebP images are supported.",
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return { valid: true, src: trimmed };
    }
  } catch {
    // Fall through to invalid message
  }
  return {
    valid: false,
    error: "Enter a valid http(s) image URL or supported image file.",
  };
}

function readImageFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("No file selected."));
      return;
    }
    if (!SUPPORTED_IMAGE_MIME_TYPES.has((file.type || "").toLowerCase())) {
      reject(new Error("Unsupported image format. Use PNG, JPEG, GIF, or WebP."));
      return;
    }
    if (file.size > MAX_NOTE_IMAGE_BYTES) {
      reject(new Error("Image file is too large (max 2 MB)."));
      return;
    }
    if (typeof FileReader === "undefined") {
      reject(new Error("File reading is unavailable in this environment."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image data."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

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
        className={`${menuWidthClass} p-1.5 bg-popover border border-border shadow-xl rounded-2xl`}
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

const EditorToolbar = ({
  editor,
  isImagePanelOpen = false,
  onToggleImagePanel,
}) => {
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
      className={`h-8 w-8 sm:h-7 sm:w-7 rounded-lg transition-colors cursor-pointer ${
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
        onClick={onToggleImagePanel}
        isActive={isImagePanelOpen || editor.isActive("image")}
        title="Insert image"
      >
        <ImagePlus className="w-3.5 h-3.5" />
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
  isDeleting = false,
}) {
  const [title, setTitle] = useState(note?.title || "");
  const [saveStatus, setSaveStatus] = useState("saved"); // 'saved' | 'saving' | 'unsaved' | 'error'
  const [isPinSaving, setIsPinSaving] = useState(false);

  const [isImagePanelOpen, setIsImagePanelOpen] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState("");
  const [imageAltInput, setImageAltInput] = useState("");
  const [imageError, setImageError] = useState("");

  const [selectedImageAttrs, setSelectedImageAttrs] = useState(null);
  const [selectedImageAlt, setSelectedImageAlt] = useState("");

  const debounceTimer = useRef(null);
  const noteId = note?._id || note?.id;

  const titleRef = useRef(title);
  const noteIdRef = useRef(noteId);
  const noteContentRef = useRef(note?.content || "");
  const isDirtyRef = useRef(false);
  const lastSyncedNoteIdRef = useRef(null);
  const isDeletingRef = useRef(Boolean(isDeleting));
  const suppressUnmountSaveRef = useRef(false);
  const prevIsDeletingRef = useRef(Boolean(isDeleting));
  const inFlightSaveRef = useRef(false);
  const fileInputRef = useRef(null);

  titleRef.current = title;
  noteIdRef.current = noteId;
  noteContentRef.current = note?.content || "";
  isDeletingRef.current = Boolean(isDeleting);

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }, []);

  useEffect(() => {
    const wasDeleting = prevIsDeletingRef.current;
    prevIsDeletingRef.current = Boolean(isDeleting);
    if (isDeleting) {
      clearPendingDebounce();
      suppressUnmountSaveRef.current = true;
    } else if (wasDeleting) {
      // Deletion was cancelled or failed -> preserve dirty state and restore unmount flush
      suppressUnmountSaveRef.current = false;
    }
  }, [isDeleting, clearPendingDebounce]);

  const performSave = useCallback(
    async (newTitle, newContent, targetNoteId = noteIdRef.current) => {
      if (!targetNoteId || isDeletingRef.current || inFlightSaveRef.current) {
        return;
      }
      inFlightSaveRef.current = true;
      isDirtyRef.current = false;
      if (noteIdRef.current === targetNoteId) {
        setSaveStatus("saving");
      }
      try {
        const res = await onUpdateNote(
          buildNoteSavePayload(newTitle, newContent),
          targetNoteId
        );
        if (res?.deleted) return;
        if (noteIdRef.current === targetNoteId && !isDirtyRef.current) {
          setSaveStatus("saved");
        }
      } catch (err) {
        console.error("Failed to auto-save note:", err);
        isDirtyRef.current = true;
        if (noteIdRef.current === targetNoteId) {
          setSaveStatus("error");
        }
      } finally {
        inFlightSaveRef.current = false;
      }
    },
    [onUpdateNote]
  );

  const performSaveRef = useRef(performSave);
  performSaveRef.current = performSave;

  const editorRef = useRef(null);
  const titleInputRef = useRef(null);

  const insertValidatedImageFile = useCallback(async (file, activeEditorInstance) => {
    const targetEditor = activeEditorInstance || editorRef.current;
    if (!targetEditor) return;
    setImageError("");
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      const check = validateNoteImageSource(dataUrl);
      if (!check.valid) {
        setImageError(check.error);
        return;
      }
      targetEditor
        .chain()
        .focus()
        .setImage({
          src: check.src,
          alt: file.name ? file.name.replace(/\.[^/.]+$/, "") : "Inserted image",
        })
        .run();
      setIsImagePanelOpen(false);
    } catch (err) {
      setImageError(err?.message || "Failed to insert image.");
    }
  }, []);

  const syncImageSelection = useCallback((activeEditor) => {
    if (!activeEditor || typeof activeEditor.isActive !== "function") {
      setSelectedImageAttrs(null);
      return;
    }
    if (activeEditor.isActive("image")) {
      const attrs = activeEditor.getAttributes?.("image") || {};
      setSelectedImageAttrs(attrs);
      setSelectedImageAlt(attrs.alt || "");
    } else {
      setSelectedImageAttrs(null);
    }
  }, []);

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
    content: note?.content || "",
    editorProps: {
      attributes: {
        class:
          "prose dark:prose-invert prose-sm focus:outline-none min-h-[340px] max-w-none text-foreground py-2 leading-relaxed",
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event?.clipboardData?.files || []).filter((f) =>
          SUPPORTED_IMAGE_MIME_TYPES.has((f.type || "").toLowerCase())
        );
        if (files.length === 0) return false;
        event.preventDefault();
        void insertValidatedImageFile(files[0]);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event?.dataTransfer?.files || []).filter((f) =>
          SUPPORTED_IMAGE_MIME_TYPES.has((f.type || "").toLowerCase())
        );
        if (files.length === 0) return false;
        event.preventDefault();
        void insertValidatedImageFile(files[0]);
        return true;
      },
    },
    onSelectionUpdate: ({ editor: activeEditor }) => {
      syncImageSelection(activeEditor);
    },
    onUpdate: ({ editor: activeEditor }) => {
      syncImageSelection(activeEditor);
      if (isDeletingRef.current) return;
      suppressUnmountSaveRef.current = false;
      isDirtyRef.current = true;
      setSaveStatus("unsaved");
      clearPendingDebounce();
      const targetId = noteIdRef.current;
      debounceTimer.current = setTimeout(() => {
        performSaveRef.current(titleRef.current, activeEditor.getHTML(), targetId);
      }, 1000);
    },
  });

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

  // Flush pending unsaved edits when switching away or unmounting, unless deleting
  useEffect(() => {
    const activeNoteId = noteId;
    return () => {
      clearPendingDebounce();
      if (suppressUnmountSaveRef.current || isDeletingRef.current) {
        return;
      }
      if (isDirtyRef.current && activeNoteId) {
        const currentHtml = editorRef.current
          ? editorRef.current.getHTML()
          : noteContentRef.current;
        performSaveRef.current(titleRef.current, currentHtml, activeNoteId);
      }
    };
  }, [noteId, clearPendingDebounce]);

  // Sync editor only when switching to a different noteId
  useEffect(() => {
    if (!editor) return;
    if (lastSyncedNoteIdRef.current === noteId) {
      return;
    }
    lastSyncedNoteIdRef.current = noteId;
    isDirtyRef.current = false;
    suppressUnmountSaveRef.current = false;
    const nextTitle = note?.title || "";
    titleRef.current = nextTitle;
    setTitle(nextTitle);
    setSaveStatus("saved");
    setSelectedImageAttrs(null);
    setIsImagePanelOpen(false);
    setImageError("");
    if (note) {
      const incoming = note.content || "";
      if (editor.getHTML() !== incoming) {
        editor.commands.setContent(incoming);
      }
    }
  }, [noteId, editor, note]);

  const handleTitleChange = (e) => {
    if (isDeletingRef.current) return;
    const newTitle = e.target.value;
    suppressUnmountSaveRef.current = false;
    titleRef.current = newTitle;
    isDirtyRef.current = true;
    setTitle(newTitle);
    setSaveStatus("unsaved");
    clearPendingDebounce();
    const targetId = noteIdRef.current;
    debounceTimer.current = setTimeout(() => {
      const currentHtml = editorRef.current
        ? editorRef.current.getHTML()
        : noteContentRef.current;
      performSaveRef.current(titleRef.current, currentHtml, targetId);
    }, 1000);
  };

  const handleTitleBlur = () => {
    if (isDeletingRef.current) return;
    if (isDirtyRef.current || saveStatus === "unsaved") {
      clearPendingDebounce();
      const currentHtml = editorRef.current
        ? editorRef.current.getHTML()
        : noteContentRef.current;
      performSaveRef.current(titleRef.current, currentHtml, noteIdRef.current);
    }
  };

  const handlePinToggle = async () => {
    if (isPinSaving || isDeletingRef.current || !noteId) return;
    const prevWasDirty = isDirtyRef.current;
    setIsPinSaving(true);
    setSaveStatus("saving");
    try {
      const res = await onUpdateNote({ pinned: !note.pinned }, noteId);
      if (res === false || res?.ok === false) {
        setSaveStatus("error");
        return;
      }
      setSaveStatus(prevWasDirty ? "unsaved" : "saved");
    } catch (err) {
      console.error("Failed to toggle pin:", err);
      setSaveStatus("error");
    } finally {
      setIsPinSaving(false);
    }
  };

  const handleGoalLinkChange = async (nextGoalId) => {
    if (isDeletingRef.current) return;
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
    if (isDeletingRef.current) return;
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
    if (isDeletingRef.current) return;
    const currentHtml = editorRef.current
      ? editorRef.current.getHTML()
      : noteContentRef.current;
    performSave(titleRef.current, currentHtml, noteIdRef.current);
  };

  const handleDeleteClick = () => {
    clearPendingDebounce();
    suppressUnmountSaveRef.current = true;
    onDeleteNote?.(noteId);
  };

  const handleInsertImageSubmit = (e) => {
    e.preventDefault();
    const check = validateNoteImageSource(imageUrlInput);
    if (!check.valid) {
      setImageError(check.error);
      return;
    }
    setImageError("");
    editor
      ?.chain()
      .focus()
      .setImage({
        src: check.src,
        alt: imageAltInput.trim() || "Note image",
      })
      .run();
    setImageUrlInput("");
    setImageAltInput("");
    setIsImagePanelOpen(false);
  };

  const handleUpdateSelectedImageAlt = () => {
    editor
      ?.chain()
      .focus()
      .updateAttributes("image", { alt: selectedImageAlt.trim() })
      .run();
  };

  const handleRemoveSelectedImage = () => {
    editor?.chain().focus().deleteSelection().run();
    setSelectedImageAttrs(null);
  };

  const currentGoalId =
    typeof note.goal === "object" ? note.goal?._id || note.goal?.id || "" : note.goal || "";
  const currentTaskId =
    typeof note.task === "object"
      ? note.task?._id || note.task?.id || ""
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
    <div
      data-testid="note-editor-container"
      className="bg-card border border-border rounded-2xl shadow-xs overflow-hidden flex flex-col min-h-[380px] max-h-[75vh] lg:max-h-[calc(100vh-var(--titlebar-height,0px)-15.5rem)]"
    >
      {/* Top Header Bar: Pin, Context Links, Save Status & Delete */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-6 py-3 border-b border-border/60 bg-muted/20 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Button
            type="button"
            variant={note.pinned ? "secondary" : "outline"}
            size="sm"
            disabled={isPinSaving || isDeleting}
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
            <span>{isPinSaving ? "Updating..." : note.pinned ? "Pinned" : "Pin"}</span>
          </Button>

          {/* Interactive Goal Link */}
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

          {/* Interactive Task Link */}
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

        {/* Save Status & Delete */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            aria-live="polite"
            className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 select-none"
          >
            {saveStatus === "saving" && (
              <>
                <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin text-primary" />
                <span>Saving...</span>
              </>
            )}
            {saveStatus === "saved" && (
              <>
                <Check className="w-3.5 h-3.5 text-success" />
                <span className="text-muted-foreground">Saved</span>
              </>
            )}
            {saveStatus === "unsaved" && (
              <span className="text-warning">Unsaved</span>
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

          <Button
            size="sm"
            variant="ghost"
            disabled={isDeleting}
            aria-label="Delete note"
            className="h-8 w-8 sm:h-7 sm:w-auto sm:px-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
            title="Delete note"
            onClick={handleDeleteClick}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Sticky Formatting Toolbar */}
      <div
        data-testid="note-editor-toolbar"
        className="sticky top-0 z-10 px-4 sm:px-6 py-2 border-b border-border/50 bg-card shrink-0 space-y-2"
      >
        <EditorToolbar
          editor={editor}
          isImagePanelOpen={isImagePanelOpen}
          onToggleImagePanel={() => {
            setImageError("");
            setIsImagePanelOpen((prev) => !prev);
          }}
        />

        {/* Inline Image Insertion Panel */}
        {isImagePanelOpen && (
          <form
            onSubmit={handleInsertImageSubmit}
            aria-label="Insert image"
            className="p-2.5 rounded-xl border border-border bg-secondary/25 space-y-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={imageUrlInput}
                onChange={(e) => {
                  setImageError("");
                  setImageUrlInput(e.target.value);
                }}
                placeholder="https://... or upload an image file"
                aria-label="Image URL"
                className="h-8 text-xs rounded-lg flex-1 min-w-[180px] bg-background"
              />
              <Input
                value={imageAltInput}
                onChange={(e) => setImageAltInput(e.target.value)}
                placeholder="Alt text (accessibility description)"
                aria-label="Image alt text"
                className="h-8 text-xs rounded-lg sm:w-52 bg-background"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload image file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void insertValidatedImageFile(file);
                  }
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-2.5 text-xs rounded-lg gap-1"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload
              </Button>
              <Button type="submit" size="sm" className="h-8 px-3 text-xs rounded-lg font-medium">
                Insert Image
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Close image panel"
                onClick={() => setIsImagePanelOpen(false)}
                className="h-8 w-8 rounded-lg"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
            {imageError && (
              <p role="alert" className="text-[11px] text-destructive font-medium">
                {imageError}
              </p>
            )}
          </form>
        )}

        {!isImagePanelOpen && imageError && (
          <p role="alert" className="text-[11px] text-destructive font-medium">
            {imageError}
          </p>
        )}

        {/* Selected Image Contextual Bar */}
        {selectedImageAttrs && (
          <div
            data-testid="selected-image-controls"
            className="flex flex-wrap items-center gap-2 p-2 rounded-xl border border-primary/25 bg-primary/5 text-xs"
          >
            <span className="font-medium text-foreground">Selected image:</span>
            <Input
              value={selectedImageAlt}
              onChange={(e) => setSelectedImageAlt(e.target.value)}
              placeholder="Describe image alt text..."
              aria-label="Selected image alt text"
              className="h-7 text-xs rounded-lg w-48 sm:w-64 bg-background"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleUpdateSelectedImageAlt}
              className="h-7 px-2.5 text-[11px] rounded-lg"
            >
              Update Alt
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleRemoveSelectedImage}
              className="h-7 px-2.5 text-[11px] rounded-lg text-destructive hover:bg-destructive/10 gap-1"
            >
              <Trash2 className="w-3 h-3" />
              Remove Image
            </Button>
          </div>
        )}
      </div>

      {/* Scrollable Writing Surface with Readable ~74ch Measure */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            editor?.chain().focus().run();
          }
        }}
        className="px-4 sm:px-8 pt-6 pb-8 flex-1 min-h-0 overflow-y-auto custom-scrollbar cursor-text"
      >
        <div
          data-testid="note-writing-measure"
          className="w-full max-w-[74ch] mx-auto space-y-4"
        >
          {/* Auto-wrapping Document Title */}
          <textarea
            ref={titleInputRef}
            rows={1}
            aria-label="Note title"
            placeholder={PLACEHOLDERS.notes.title}
            value={title}
            disabled={isDeleting}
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
            className="min-h-[320px] cursor-text"
          >
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>

      {/* Subtle Document Footer */}
      <div className="px-5 sm:px-6 py-2.5 border-t border-border/40 bg-muted/10 flex items-center justify-between text-[11px] text-muted-foreground shrink-0">
        <span className="tabular-nums">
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
