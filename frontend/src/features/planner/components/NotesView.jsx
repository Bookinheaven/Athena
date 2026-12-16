import { useState, useMemo, useRef } from "react";
import {
  FileText,
  Plus,
  Pin,
  Search,
  NotebookPen,
  X,
  Target,
  Tag,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { Input } from "@/components/ui/input.jsx";
import NoteEditor from "./NoteEditor.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import { buildNoteSearchIndex } from "@/utils/noteTextUtils.js";

const formatNoteDate = (value) => {
  const date = new Date(value || Date.now());
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
};

export default function NotesView({
  notes = [],
  goals = [],
  tasks = [],
  selectedNoteId = null,
  onSelectNote,
  onUpdateNote,
  onDeleteNote,
  onOpenCreateNote,
  searchQuery: controlledSearch,
  onSearchChange,
  filterMode: controlledFilterMode,
  onFilterModeChange,
}) {
  const [localSearch, setLocalSearch] = useState("");
  const [localFilterMode, setLocalFilterMode] = useState("all"); // 'all' | 'pinned'
  const search = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setSearch = onSearchChange || setLocalSearch;
  const filterMode =
    controlledFilterMode !== undefined ? controlledFilterMode : localFilterMode;
  const setFilterMode = onFilterModeChange || setLocalFilterMode;
  const noteIndexCacheRef = useRef(new Map());

  const noteIndex = useMemo(
    () => buildNoteSearchIndex(notes, noteIndexCacheRef),
    [notes]
  );

  const pinnedCount = useMemo(
    () => notes.filter((n) => Boolean(n.pinned)).length,
    [notes]
  );

  const filteredNotes = useMemo(() => {
    const trimmed = search.trim();
    const q = trimmed ? trimmed.toLowerCase() : "";
    return notes
      .filter((n, idx) => {
        if (filterMode === "pinned" && !n.pinned) return false;
        if (!q) return true;
        const key = n._id || n.id ? String(n._id || n.id) : `idx-${idx}`;
        const indexed = noteIndex.get(key);
        if (indexed) {
          return indexed.titleLower.includes(q) || indexed.searchLower.includes(q);
        }
        return Boolean(n.title?.toLowerCase().includes(q));
      })
      .sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        return (
          new Date(b.updatedAt || b.createdAt || 0) -
          new Date(a.updatedAt || a.createdAt || 0)
        );
      });
  }, [notes, noteIndex, search, filterMode]);

  const goalsById = useMemo(
    () => new Map(goals.map((g) => [String(g._id || g.id), g])),
    [goals]
  );

  const tasksById = useMemo(
    () => new Map(tasks.map((t) => [String(t._id || t.id), t])),
    [tasks]
  );

  const selectedNote = useMemo(() => {
    if (!selectedNoteId) return null;
    return notes.find((n) => (n._id || n.id) === selectedNoteId) || null;
  }, [notes, selectedNoteId]);

  const hasActiveFilter = Boolean(search.trim()) || filterMode !== "all";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Planning Notes
          </h2>
          <p className="text-sm text-muted-foreground">
            Capture context, scratchpads, and references for your tasks and goals.
          </p>
        </div>

        <Button
          size="sm"
          onClick={onOpenCreateNote}
          className="gap-1.5 rounded-xl font-semibold shadow-xs"
        >
          <Plus className="w-4 h-4" />
          New Note
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Notes List Panel */}
        <div className="lg:col-span-5 xl:col-span-4">
          <Card className="border-border bg-card shadow-xs rounded-2xl overflow-hidden flex flex-col">
            {/* Search & Quick Filter Header */}
            <div className="p-3.5 border-b border-border/60 bg-muted/20 space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  aria-label="Search notes"
                  placeholder={PLACEHOLDERS.notes.search}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 pr-8 h-8 text-xs rounded-lg bg-background/70"
                />
                {search && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Clear note search"
                    onClick={() => setSearch("")}
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant={filterMode === "all" ? "secondary" : "ghost"}
                    onClick={() => setFilterMode("all")}
                    className="h-6 px-2 text-[11px] font-medium rounded-md"
                  >
                    All ({notes.length})
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={filterMode === "pinned" ? "secondary" : "ghost"}
                    onClick={() => setFilterMode("pinned")}
                    className="h-6 px-2 text-[11px] font-medium rounded-md gap-1"
                  >
                    <Pin className="w-3 h-3" />
                    Pinned ({pinnedCount})
                  </Button>
                </div>

                {hasActiveFilter && (
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {filteredNotes.length} shown
                  </span>
                )}
              </div>
            </div>

            {/* Padded Scrollable Notes List */}
            <div className="p-2.5 space-y-2 max-h-[580px] overflow-y-auto custom-scrollbar">
              {filteredNotes.length > 0 ? (
                filteredNotes.map((note) => {
                  const noteId = note._id || note.id;
                  const isSelected = noteId === selectedNoteId;
                  const goalId =
                    typeof note.goal === "object" ? note.goal?._id : note.goal;
                  const taskId =
                    typeof note.task === "object"
                      ? note.task?._id
                      : note.task || note.taskId;
                  const goalObj = goalId
                    ? goalsById.get(String(goalId))
                    : null;
                  const taskObj = taskId
                    ? tasksById.get(String(taskId))
                    : null;
                  const previewText =
                    noteIndex.get(String(noteId))?.preview ?? "";

                  return (
                    <button
                      key={noteId}
                      type="button"
                      onClick={() => onSelectNote(noteId)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`w-full text-left p-3 rounded-xl border cursor-pointer transition-colors space-y-1.5 ${
                        isSelected
                          ? "bg-primary/10 border-primary/40 shadow-2xs"
                          : "bg-background/40 border-border/60 hover:bg-muted/40 hover:border-border"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {note.pinned && (
                            <Pin className="w-3 h-3 text-primary shrink-0 fill-current" />
                          )}
                          <h4
                            className={`text-sm font-semibold truncate min-w-0 ${
                              isSelected
                                ? "text-primary"
                                : "text-card-foreground"
                            }`}
                          >
                            {note.title || "Untitled Note"}
                          </h4>
                        </div>
                        <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">
                          {formatNoteDate(note.updatedAt || note.createdAt)}
                        </span>
                      </div>

                      {previewText ? (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {previewText}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground/60 italic">
                          Empty note
                        </p>
                      )}

                      {(goalObj || taskObj) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {goalObj && (
                            <Badge
                              variant="secondary"
                              className="text-[11px] font-medium justify-start max-w-[140px]"
                            >
                              <Target className="w-3 h-3 shrink-0 text-primary/80" />
                              <span className="truncate min-w-0">
                                {goalObj.title}
                              </span>
                            </Badge>
                          )}
                          {taskObj && (
                            <Badge
                              variant="outline"
                              className="text-[11px] font-medium justify-start max-w-[165px]"
                            >
                              <Tag className="w-3 h-3 shrink-0 text-muted-foreground" />
                              <span className="truncate min-w-0">
                                {taskObj.title}
                              </span>
                            </Badge>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="p-8 text-center space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {hasActiveFilter ? "No matching notes" : "No notes yet"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {hasActiveFilter
                        ? "Try clearing your search or pinned filter."
                        : "Capture thoughts, research, or task context."}
                    </p>
                  </div>
                  {hasActiveFilter ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-xl font-medium text-xs"
                      onClick={() => {
                        setSearch("");
                        setFilterMode("all");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-xl font-medium text-xs gap-1.5"
                      onClick={onOpenCreateNote}
                    >
                      <Plus className="w-3.5 h-3.5" /> Create your first note
                    </Button>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right Column: Note Editor */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          {selectedNote ? (
            <NoteEditor
              key={selectedNote._id || selectedNote.id}
              note={selectedNote}
              goals={goals}
              tasks={tasks}
              onUpdateNote={onUpdateNote}
              onDeleteNote={onDeleteNote}
            />
          ) : (
            <Card className="border-border/60 bg-card/40 border-dashed rounded-2xl min-h-[460px] flex items-center justify-center">
              <CardContent className="p-12 text-center text-xs text-muted-foreground space-y-3 max-w-sm">
                <div className="w-12 h-12 rounded-2xl bg-secondary/60 text-muted-foreground flex items-center justify-center mx-auto">
                  <NotebookPen className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-foreground text-sm">
                    No note selected
                  </p>
                  <p className="text-muted-foreground leading-relaxed">
                    Select a note from the left to view or edit, or create a new
                    note to start writing.
                  </p>
                </div>
                <Button
                  size="sm"
                  className="rounded-xl font-semibold text-xs gap-1.5"
                  onClick={onOpenCreateNote}
                >
                  <Plus className="w-3.5 h-3.5" /> New Note
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
