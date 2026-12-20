import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  X,
  Trash2,
  Plus,
  Link,
  ChevronDown,
  Bold,
  Italic,
  Strikethrough,
  List,
  ListOrdered,
  Quote,
  NotebookPen,
  FolderOpen,
  CheckCircle2,
  Search,
  Calendar,
  Clock,
  ArrowLeft,
  Layers,
  FileText,
  ListTodo,
} from "lucide-react";
import { useEditor, EditorContent } from "@tiptap/react";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { buildNoteSearchIndex } from "@/utils/noteTextUtils.js";

const MenuBar = ({ editor }) => {
  if (!editor) return null;

  const Button = ({ onClick, disabled, isActive, title, children }) => (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={Boolean(isActive)}
      className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${isActive
        ? "bg-primary/15 text-primary"
        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
        }`}
    >
      {children}
    </button>
  );

  return (
    <div
      role="toolbar"
      aria-label="Focus note formatting"
      className="flex flex-wrap items-center gap-0.5 p-1 bg-secondary/40 border border-border rounded-xl mb-3 w-fit shrink-0"
    >
      <Button
        onClick={() => editor.chain().focus().toggleBold().run()}
        disabled={!editor.can().chain().focus().toggleBold().run()}
        isActive={editor.isActive("bold")}
        title="Bold"
      >
        <Bold size={15} strokeWidth={2.25} />
      </Button>
      <Button
        onClick={() => editor.chain().focus().toggleItalic().run()}
        disabled={!editor.can().chain().focus().toggleItalic().run()}
        isActive={editor.isActive("italic")}
        title="Italic"
      >
        <Italic size={15} strokeWidth={2.25} />
      </Button>
      <Button
        onClick={() => editor.chain().focus().toggleStrike().run()}
        disabled={!editor.can().chain().focus().toggleStrike().run()}
        isActive={editor.isActive("strike")}
        title="Strikethrough"
      >
        <Strikethrough size={15} strokeWidth={2.25} />
      </Button>
      <div className="w-px h-4 bg-border mx-1" />
      <Button
        onClick={() => editor.chain().focus().toggleBulletList().run()}
        isActive={editor.isActive("bulletList")}
        title="Bullet list"
      >
        <List size={15} strokeWidth={2.25} />
      </Button>
      <Button
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
        isActive={editor.isActive("orderedList")}
        title="Numbered list"
      >
        <ListOrdered size={15} strokeWidth={2.25} />
      </Button>
      <div className="w-px h-4 bg-border mx-1" />
      <Button
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
        isActive={editor.isActive("blockquote")}
        title="Quote"
      >
        <Quote size={15} strokeWidth={2.25} />
      </Button>
    </div>
  );
};

export function shouldSyncNoteField({
  noteId,
  lastSyncedNoteId,
  hasPendingLocalChange,
  hasInFlightSave,
  isFocused = false,
  incomingValue,
  currentLocalValue,
}) {
  if (!noteId) return false;
  if (noteId !== lastSyncedNoteId) return true;
  if (hasPendingLocalChange || hasInFlightSave || isFocused) return false;
  return incomingValue !== currentLocalValue;
}

export const Notes = ({
  show = true,
  onClose,
  hideHeader = false,
  notes = [],
  todos = [],
  tasks = [],
  createNote,
  updateNote,
  deleteNote,
  config = {},
}) => {
  const defaultScope = config?.defaultScope === "general" ? "general" : "all";
  const showTaskSelector = config?.showTaskSelector !== false;
  const showSearch = config?.showSearch !== false;
  const showFormattingBar = config?.showFormattingBar !== false;
  const showTimestamps = config?.showTimestamps !== false;
  const showNotePreview = config?.showNotePreview !== false;
  const compactEditor = Boolean(config?.compactEditor);

  const [selectedTaskId, setSelectedTaskId] = useState(defaultScope);
  const prevDefaultScopeRef = useRef(defaultScope);
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    if (prevDefaultScopeRef.current !== defaultScope) {
      prevDefaultScopeRef.current = defaultScope;
      setSelectedTaskId(defaultScope);
    }
  }, [defaultScope]);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const debounceRef = useRef(null);
  const titleDebounceRef = useRef(null);
  const [localTitle, setLocalTitle] = useState("");

  const pendingChangesRef = useRef({ id: null, title: undefined, content: undefined });
  const inFlightSavesRef = useRef(new Map());
  const previousEditingId = useRef(editingId);
  const notesRef = useRef(notes);
  const editingIdRef = useRef(editingId);
  const localTitleRef = useRef(localTitle);
  const lastSyncedTitleNoteIdRef = useRef(null);
  const lastSyncedContentNoteIdRef = useRef(null);
  const suppressEditorSyncRef = useRef(false);

  editingIdRef.current = editingId;
  localTitleRef.current = localTitle;

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const flushPendingSave = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (titleDebounceRef.current) {
      clearTimeout(titleDebounceRef.current);
      titleDebounceRef.current = null;
    }

    const pending = pendingChangesRef.current;
    if (!pending.id) return;

    const payload = {};
    if (pending.content !== undefined) payload.content = pending.content;
    if (pending.title !== undefined) payload.title = pending.title;

    if (Object.keys(payload).length > 0) {
      const targetId = pending.id;
      pendingChangesRef.current = { id: null, title: undefined, content: undefined };
      const currentCount = inFlightSavesRef.current.get(targetId) || 0;
      inFlightSavesRef.current.set(targetId, currentCount + 1);

      Promise.resolve(updateNote(targetId, payload)).finally(() => {
        const nextCount = (inFlightSavesRef.current.get(targetId) || 1) - 1;
        if (nextCount <= 0) {
          inFlightSavesRef.current.delete(targetId);
        } else {
          inFlightSavesRef.current.set(targetId, nextCount);
        }
      });
    }
  }, [updateNote]);

  const flushPendingSaveRef = useRef(flushPendingSave);
  flushPendingSaveRef.current = flushPendingSave;

  // Flush pending changes before editingId changes
  useEffect(() => {
    return () => {
      flushPendingSave();
    };
  }, [editingId, flushPendingSave]);

  // Flush pending changes when drawer closes or unmounts
  useEffect(() => {
    if (!show) {
      flushPendingSave();
    }
  }, [show, flushPendingSave]);

  useEffect(() => {
    return () => {
      flushPendingSave();
    };
  }, [flushPendingSave]);

  useEffect(() => {
    const prevId = previousEditingId.current;
    if (prevId && prevId !== editingId) {
      const prevNote = notesRef.current.find((n) => n.id === prevId);
      if (prevNote) {
        const hasPendingTitle =
          pendingChangesRef.current.id === prevId &&
          Boolean(pendingChangesRef.current.title?.trim());
        const hasPendingContent =
          pendingChangesRef.current.id === prevId &&
          Boolean(
            pendingChangesRef.current.content &&
            pendingChangesRef.current.content !== "<p></p>"
          );

        const isEmpty =
          (!prevNote.title || !prevNote.title.trim()) &&
          (!prevNote.content || prevNote.content === "<p></p>") &&
          !localTitleRef.current.trim() &&
          !hasPendingTitle &&
          !hasPendingContent;

        const isCurrentlyEditing = prevId === editingId;
        if (isEmpty && !isCurrentlyEditing) {
          deleteNote(prevId);
        }
      }
    }

    previousEditingId.current = editingId;
  }, [editingId, deleteNote]);

  const notesIndexCacheRef = useRef(new Map());

  const { allAvailableTasks, availableTasksById } = useMemo(() => {
    const map = new Map();
    // 1. Tasks from tasks prop (hydrated by useFocusTasks)
    (tasks || []).forEach((t) => {
      const id = String(t._id || t.id);
      if (id) {
        map.set(id, {
          id,
          _id: id,
          title: t.title || t.name || t.text || "Untitled Task",
          status: t.status,
        });
      }
    });
    // 2. Todos from session checklist
    (todos || []).forEach((t) => {
      const id = String(t.id || t._id);
      if (id) {
        const existing = map.get(id);
        map.set(id, {
          id,
          _id: id,
          title: t.title || t.text || existing?.title || "Untitled Task",
          status: t.status || existing?.status,
        });
      }
    });
    // 3. Notes referencing tasks
    notes.forEach((n) => {
      const raw = n.taskId || (typeof n.task === "object" ? n.task?._id : n.task);
      if (raw) {
        const id = String(raw);
        if (!map.has(id)) {
          const title =
            (typeof n.task === "object" && n.task?.title) ||
            n.taskTitle ||
            "Linked Task";
          map.set(id, { id, _id: id, title, status: null });
        }
      }
    });
    return {
      allAvailableTasks: Array.from(map.values()),
      availableTasksById: map,
    };
  }, [tasks, todos, notes]);

  const noteSearchIndex = useMemo(
    () => buildNoteSearchIndex(notes, notesIndexCacheRef),
    [notes]
  );

  const selectedTask = useMemo(
    () => (selectedTaskId ? availableTasksById.get(String(selectedTaskId)) : undefined),
    [selectedTaskId, availableTasksById]
  );

  const filteredNotes = useMemo(() => {
    let baseNotes = notes;
    if (selectedTaskId === "all") {
      baseNotes = notes;
    } else if (selectedTaskId === "general" || !selectedTaskId) {
      baseNotes = notes.filter((n) => {
        const raw = n.taskId || (typeof n.task === "object" ? n.task?._id : n.task);
        return !raw;
      });
    } else {
      const targetId = String(selectedTaskId);
      baseNotes = notes.filter((n) => {
        const raw = n.taskId || (typeof n.task === "object" ? n.task?._id : n.task);
        return String(raw) === targetId;
      });
    }

    const trimmed = searchQuery.trim();
    if (trimmed) {
      const query = trimmed.toLowerCase();
      return baseNotes.filter((n) => {
        const indexed = noteSearchIndex.get(String(n._id || n.id));
        if (indexed) {
          return indexed.titleLower.includes(query) || indexed.searchLower.includes(query);
        }
        return Boolean(n.title?.toLowerCase().includes(query));
      });
    }
    return baseNotes;
  }, [notes, noteSearchIndex, selectedTaskId, searchQuery]);

  const currentNote = useMemo(
    () => notes.find((n) => n.id === editingId),
    [notes, editingId]
  );

  const noteCounts = useMemo(() => {
    return notes.reduce((acc, note) => {
      const raw = note.taskId || (typeof note.task === "object" ? note.task?._id : note.task);
      const key = raw ? String(raw) : "general";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
  }, [notes]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Image,
      Placeholder.configure({
        placeholder: PLACEHOLDERS.notes.editorSlashCommands,
      }),
    ],
    content: "",
    onUpdate: ({ editor: activeEditor }) => {
      if (suppressEditorSyncRef.current) return;
      const activeId = editingIdRef.current;
      if (!activeId) return;
      const html = activeEditor.getHTML();
      if (pendingChangesRef.current.id && pendingChangesRef.current.id !== activeId) {
        flushPendingSaveRef.current();
      }
      pendingChangesRef.current.id = activeId;
      pendingChangesRef.current.content = html;

      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        flushPendingSaveRef.current();
      }, 800);
    },
    editorProps: {
      attributes: {
        class: "ProseMirror prose dark:prose-invert max-w-none text-foreground focus:outline-none text-[15px] leading-relaxed cursor-text min-h-[150px]",
      },
      handleDOMEvents: {
        blur: () => {
          flushPendingSaveRef.current();
          return false;
        },
      },
    },
  });

  useEffect(() => {
    const noteId = currentNote?.id;
    if (!noteId) {
      lastSyncedTitleNoteIdRef.current = null;
      setLocalTitle("");
      return;
    }

    const incomingTitle = currentNote?.title || "";
    const hasPendingTitle =
      pendingChangesRef.current.id === noteId &&
      pendingChangesRef.current.title !== undefined;
    const hasInFlight = (inFlightSavesRef.current.get(noteId) || 0) > 0;

    if (
      shouldSyncNoteField({
        noteId,
        lastSyncedNoteId: lastSyncedTitleNoteIdRef.current,
        hasPendingLocalChange: hasPendingTitle,
        hasInFlightSave: hasInFlight,
        incomingValue: incomingTitle,
        currentLocalValue: localTitleRef.current,
      })
    ) {
      lastSyncedTitleNoteIdRef.current = noteId;
      setLocalTitle(incomingTitle);
    } else if (noteId !== lastSyncedTitleNoteIdRef.current) {
      lastSyncedTitleNoteIdRef.current = noteId;
    }
  }, [currentNote?.id, currentNote?.title]);

  useEffect(() => {
    if (!editor) return;
    const noteId = currentNote?.id;
    if (!noteId) {
      lastSyncedContentNoteIdRef.current = null;
      return;
    }

    const currentEditorContent = editor.getHTML();
    const newContent = currentNote?.content || "<p></p>";
    const hasPendingContent =
      pendingChangesRef.current.id === noteId &&
      pendingChangesRef.current.content !== undefined;
    const hasInFlight = (inFlightSavesRef.current.get(noteId) || 0) > 0;

    if (
      shouldSyncNoteField({
        noteId,
        lastSyncedNoteId: lastSyncedContentNoteIdRef.current,
        hasPendingLocalChange: hasPendingContent,
        hasInFlightSave: hasInFlight,
        isFocused: Boolean(editor.isFocused),
        incomingValue: newContent,
        currentLocalValue: currentEditorContent,
      })
    ) {
      lastSyncedContentNoteIdRef.current = noteId;
      suppressEditorSyncRef.current = true;
      editor.commands.setContent(newContent);
      suppressEditorSyncRef.current = false;
    } else if (noteId !== lastSyncedContentNoteIdRef.current) {
      lastSyncedContentNoteIdRef.current = noteId;
    }
  }, [currentNote?.id, currentNote?.content, editor]);

  const handleTitleChange = (e) => {
    const newTitle = e.target.value;
    setLocalTitle(newTitle);

    const activeId = editingIdRef.current;
    if (!activeId) return;
    pendingChangesRef.current.id = activeId;
    pendingChangesRef.current.title = newTitle;

    if (titleDebounceRef.current) clearTimeout(titleDebounceRef.current);
    titleDebounceRef.current = setTimeout(() => {
      flushPendingSaveRef.current();
    }, 600);
  };

  const handlePaste = (event) => {
    if (!editor) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let item of items) {
      const file = item.getAsFile();
      if (file && file.type.startsWith("image")) {
        const reader = new FileReader();
        reader.onload = (e) => {
          editor.chain().focus().setImage({ src: e.target.result }).run();
        };
        reader.readAsDataURL(file);
        event.preventDefault();
        return;
      }
    }
  };

  const handleDrop = (event) => {
    if (!editor) return;
    const file = event.dataTransfer?.files?.[0];
    if (file && file.type.startsWith("image")) {
      const reader = new FileReader();
      reader.onload = (e) => {
        editor.chain().focus().setImage({ src: e.target.result }).run();
      };
      reader.readAsDataURL(file);
      event.preventDefault();
    }
  };

  const handleCreateNote = async () => {
    flushPendingSave();
    if (editingId) {
      const activeNote = notes.find((n) => n.id === editingId);
      const isEmpty =
        !activeNote?.title?.trim() &&
        (!activeNote?.content || activeNote?.content === "<p></p>");
      if (isEmpty) return;
    }
    const existingEmptyNote = filteredNotes.find(
      (n) => !n.title?.trim() && (!n.content || n.content === "<p></p>")
    );
    if (existingEmptyNote) {
      setEditingId(existingEmptyNote.id);
      return;
    }
    const targetTaskId =
      selectedTaskId === "all" || selectedTaskId === "general" || !selectedTaskId
        ? null
        : selectedTaskId;

    const res = await createNote({
      title: "",
      content: "<p></p>",
      task: targetTaskId,
      taskId: targetTaskId,
    });
    if (!res) return;
    setEditingId(res.id);
  };

  const handleDelete = async (id) => {
    if (pendingChangesRef.current.id === id) {
      pendingChangesRef.current = { id: null, title: undefined, content: undefined };
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (titleDebounceRef.current) clearTimeout(titleDebounceRef.current);
    }
    await deleteNote(id);
    if (editingId === id) setEditingId(null);
  };

  const handleDeleteGroup = async () => {
    const contextName =
      selectedTaskId === "all"
        ? "All Notes"
        : selectedTask
          ? `"${selectedTask.title || selectedTask.text}"`
          : "General Notes";
    if (window.confirm(`Delete all notes for ${contextName}?`)) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (titleDebounceRef.current) clearTimeout(titleDebounceRef.current);
      pendingChangesRef.current = { id: null, title: undefined, content: undefined };
      for (let note of filteredNotes) {
        await deleteNote(note.id);
      }
      setEditingId(null);
    }
  };

  if (!show) return null;

  return (
    <div className={`flex flex-col h-full w-full p-4 ${hideHeader ? "bg-transparent" : "bg-card"}`}>
      {!hideHeader && (
        <div className="flex justify-between items-center px-5 py-4 border-b border-border bg-card/80 backdrop-blur-md shrink-0 z-20">
          <h3 className="text-sm font-black tracking-wide text-foreground flex items-center gap-2">
            {selectedTaskId === "all"
              ? "All Notes"
              : selectedTaskId === "general" || !selectedTaskId
                ? "General Notes"
                : `${selectedTask?.title || "Task"} Notes`}
          </h3>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors active:scale-95"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {showTaskSelector && (
      <div className={`${hideHeader ? "px-1 py-2.5 bg-transparent" : "px-5 py-3 bg-muted/20"} border-b border-border/50 shrink-0 z-10`}>
        <div className="flex justify-between items-center text-xs mb-3">
          <span className="flex items-center gap-1.5 font-bold text-muted-foreground uppercase tracking-wider">
            <Link size={12} strokeWidth={2.5} /> Link Context
          </span>
          {filteredNotes.length > 0 && (
            <button
              type="button"
              onClick={handleDeleteGroup}
              className="text-[11px] font-bold text-destructive bg-destructive/10 border border-destructive/20 hover:bg-destructive/20 px-2 py-1 rounded transition-all duration-200"
            >
              Clear All
            </button>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
            className="w-full flex items-center justify-between p-2.5 rounded-xl border border-border bg-secondary/50 hover:bg-secondary/80 text-foreground text-xs font-semibold transition-all duration-200 shadow-2xs"
          >
            <div className="flex items-center gap-2 truncate">
              {selectedTaskId === "all" ? (
                <Layers size={14} className="text-primary shrink-0" />
              ) : selectedTaskId === "general" || !selectedTaskId ? (
                <FileText size={14} className="text-primary shrink-0" />
              ) : (
                <ListTodo size={14} className="text-primary shrink-0" />
              )}
              <span className="truncate">
                {selectedTaskId === "all"
                  ? "All Notes"
                  : selectedTaskId === "general" || !selectedTaskId
                    ? "General Notes (No Task)"
                    : selectedTask?.title || selectedTask?.text || "Task Notes"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-1.5 py-0.5 rounded-md bg-muted text-[10px] text-muted-foreground font-mono">
                {selectedTaskId === "all"
                  ? notes.length
                  : selectedTaskId === "general" || !selectedTaskId
                    ? (noteCounts["general"] || 0)
                    : (noteCounts[selectedTaskId] || 0)}
              </span>
              <ChevronDown
                size={14}
                className={`text-muted-foreground transition-transform duration-200 ${isDropdownOpen ? "rotate-180" : ""
                  }`}
              />
            </div>
          </button>

          {isDropdownOpen && (
            <>
              {/* Dismiss backdrop */}
              <div
                className="fixed inset-0 z-40"
                onClick={() => setIsDropdownOpen(false)}
              />
              <div className="absolute top-full left-0 right-0 mt-1.5 p-1.5 bg-popover text-popover-foreground border border-border rounded-xl shadow-xl z-50 flex flex-col gap-1 max-h-64 overflow-y-auto custom-scrollbar">
                {/* All Notes Option */}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTaskId("all");
                    setIsDropdownOpen(false);
                    setEditingId(null);
                  }}
                  className={`flex items-center justify-between p-2 rounded-lg text-xs font-medium transition-colors ${selectedTaskId === "all"
                      ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                      : "text-foreground hover:bg-secondary"
                    }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <Layers size={13} className="shrink-0 opacity-80" />
                    <span className="truncate">All Notes</span>
                  </div>
                  <span
                    className={`text-[10px] shrink-0 font-mono ${selectedTaskId === "all"
                        ? "text-primary-foreground/90 font-bold"
                        : "text-muted-foreground"
                      }`}
                  >
                    ({notes.length})
                  </span>
                </button>

                {/* General Notes Option */}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTaskId("general");
                    setIsDropdownOpen(false);
                    setEditingId(null);
                  }}
                  className={`flex items-center justify-between p-2 rounded-lg text-xs font-medium transition-colors ${selectedTaskId === "general" || !selectedTaskId
                      ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                      : "text-foreground hover:bg-secondary"
                    }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <FileText size={13} className="shrink-0 opacity-80" />
                    <span className="truncate">General Notes</span>
                  </div>
                  <span
                    className={`text-[10px] shrink-0 font-mono ${selectedTaskId === "general" || !selectedTaskId
                        ? "text-primary-foreground/90 font-bold"
                        : "text-muted-foreground"
                      }`}
                  >
                    ({noteCounts["general"] || 0})
                  </span>
                </button>

                {/* Tasks Section */}
                {allAvailableTasks.length > 0 && (
                  <>
                    <div className="pt-2 pb-1 px-2 border-t border-border/60 text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center justify-between">
                      <span>Tasks</span>
                      <span>({allAvailableTasks.length})</span>
                    </div>
                    {allAvailableTasks.map((task) => {
                      const isSelected = String(selectedTaskId) === String(task.id);
                      const isCompleted =
                        task.status === "completed" || task.status === "Completed";
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => {
                            setSelectedTaskId(task.id);
                            setIsDropdownOpen(false);
                            setEditingId(null);
                          }}
                          className={`flex items-center justify-between p-2 rounded-lg text-xs text-left font-medium transition-colors ${isSelected
                              ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                              : "text-foreground hover:bg-secondary"
                            }`}
                        >
                          <div className="flex items-center gap-2 truncate min-w-0 pr-2">
                            {isCompleted ? (
                              <CheckCircle2
                                size={13}
                                className={`shrink-0 ${isSelected
                                    ? "text-primary-foreground"
                                    : "text-emerald-500"
                                  }`}
                              />
                            ) : (
                              <ListTodo
                                size={13}
                                className={`shrink-0 ${isSelected
                                    ? "text-primary-foreground"
                                    : "text-primary"
                                  }`}
                              />
                            )}
                            <span className="truncate">{task.title}</span>
                          </div>
                          <span
                            className={`text-[10px] shrink-0 font-mono ${isSelected
                                ? "text-primary-foreground/90 font-bold"
                                : "text-muted-foreground"
                              }`}
                          >
                            ({noteCounts[task.id] || 0})
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      )}

      <div className="flex-1 flex flex-col min-h-0 relative">
        <div
          className={`flex items-center border-b border-border/50 shrink-0 gap-2 ${
            hideHeader ? "bg-transparent" : "bg-muted/20"
          } ${
            compactEditor ? "p-2 px-3" : hideHeader ? "py-2.5 px-1" : "p-3 px-5"
          } ${showSearch ? "justify-between" : "justify-end"}`}
        >
          {showSearch && (
            <div className="relative flex-1">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder={PLACEHOLDERS.notes.searchContext}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-7 pr-3 py-1.5 bg-background border border-border rounded-lg text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handleCreateNote}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold transition-all shadow-2xs shrink-0 cursor-pointer"
          >
            <Plus size={14} strokeWidth={2.5} /> New Note
          </button>
        </div>

        <div className="flex-1 flex flex-col min-h-0">
          {editingId && currentNote ? (
            <div
              className={`flex-1 flex flex-col overflow-y-auto custom-scrollbar relative ${
                compactEditor ? "p-3" : "p-4 sm:p-5"
              }`}
              onPaste={handlePaste}
              onDrop={handleDrop}
            >
              <div className="flex items-center justify-between gap-2 mb-3 pb-2.5 border-b border-border">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 font-semibold px-2.5 py-1 rounded-lg bg-primary/10 hover:bg-primary/20 transition-all cursor-pointer"
                >
                  <ArrowLeft size={13} />
                  <span>All Notes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="text-xs text-muted-foreground hover:text-foreground font-medium px-2 py-1 rounded hover:bg-secondary transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>

              <textarea
                rows={1}
                aria-label="Note title"
                placeholder={PLACEHOLDERS.notes.title}
                value={localTitle}
                onChange={handleTitleChange}
                onBlur={flushPendingSave}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    editor?.chain().focus().run();
                  }
                }}
                className="w-full bg-transparent border-0 p-0 text-base sm:text-lg font-bold text-foreground placeholder:text-muted-foreground/50 resize-none overflow-hidden focus:outline-none focus-visible:outline-none mb-3"
              />

              {showFormattingBar && <MenuBar editor={editor} />}

              <div
                onClick={() => editor?.chain().focus().run()}
                className="flex-1 overflow-y-auto custom-scrollbar mt-2 cursor-text"
              >
                <EditorContent editor={editor} />
              </div>
            </div>
          ) : (
            <div
              className={`flex-1 flex flex-col overflow-y-auto custom-scrollbar ${
                hideHeader ? "bg-transparent" : "bg-muted/10"
              } ${
                compactEditor ? "p-2 space-y-1.5" : hideHeader ? "py-2.5 px-1 space-y-2" : "p-3 space-y-2"
              }`}
            >
              {filteredNotes.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground text-xs flex flex-col items-center justify-center flex-1 my-auto">
                  <NotebookPen size={28} className="mb-3 opacity-40 text-primary" />
                  <p className="font-semibold text-foreground text-sm">No notes found</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                    Create a note to jot down thoughts, ideas, or references during this session.
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateNote}
                    className="mt-4 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold transition-all shadow-2xs cursor-pointer"
                  >
                    <Plus size={14} strokeWidth={2.5} /> Create Note
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredNotes.map((note) => {
                    const isSelected = note.id === editingId;
                    const dateStr = note.updatedAt
                      ? new Date(note.updatedAt).toLocaleDateString([], { month: "short", day: "numeric" })
                      : "";
                    const rawTaskId =
                      note.taskId ||
                      (typeof note.task === "object" ? note.task?._id : note.task);
                    const linkedTask = rawTaskId
                      ? availableTasksById.get(String(rawTaskId)) || null
                      : null;
                    const notePreview =
                      noteSearchIndex.get(String(note._id || note.id))?.preview || "";

                    return (
                      <div
                        key={note.id}
                        className={`group p-3 rounded-xl border text-left motion-safe:transition-all motion-safe:duration-200 relative ${isSelected
                            ? "bg-primary/10 border-primary/30 shadow-xs"
                            : "bg-card border-border/60 hover:border-border hover:bg-secondary/40"
                          }`}
                      >
                        <div className="flex justify-between items-start gap-2 mb-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingId(note.id)}
                            className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
                          >
                            <span className="text-xs font-bold truncate block text-foreground group-hover:text-primary transition-colors">
                              {note.title?.trim() || "Untitled Note"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(note.id)}
                            aria-label={`Delete note ${note.title?.trim() || "Untitled Note"}`}
                            className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 p-1 hover:text-destructive text-muted-foreground rounded motion-safe:transition-opacity cursor-pointer shrink-0"
                            title="Delete note"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setEditingId(note.id)}
                          aria-label={`Open note ${note.title?.trim() || "Untitled Note"}`}
                          className="w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md block"
                        >
                          {showNotePreview && (
                            <div className="text-[11px] text-muted-foreground line-clamp-2 opacity-80 mb-2 leading-relaxed">
                              {notePreview || "Empty note content..."}
                            </div>
                          )}

                          {showTimestamps && (
                            <div className="flex items-center justify-between text-[10px] text-muted-foreground opacity-70">
                              <div className="flex items-center gap-2">
                                {dateStr && (
                                  <div className="flex items-center gap-1">
                                    <Clock size={10} />
                                    <span>{dateStr}</span>
                                  </div>
                                )}
                                {selectedTaskId === "all" && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium truncate max-w-[120px] ${linkedTask
                                        ? "bg-primary/10 text-primary"
                                        : "bg-muted text-muted-foreground"
                                      }`}
                                  >
                                    {linkedTask ? linkedTask.title : "General"}
                                  </span>
                                )}
                              </div>
                              <span className="text-primary font-medium opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex items-center gap-0.5">
                                Edit note →
                              </span>
                            </div>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Notes;
