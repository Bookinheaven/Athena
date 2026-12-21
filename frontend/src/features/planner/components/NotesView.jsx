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

function getLinkedEntityId(raw) {
  if (!raw) return "";
  if (typeof raw === "object") {
    return raw._id || raw.id ? String(raw._id || raw.id) : "";
  }
  return String(raw);
}

export default function NotesView({
  notes = [],
  goals = [],
  tasks = [],
  selectedNoteId = null,
  onSelectNote,
  onUpdateNote,
  onDeleteNote,
  deletingNoteId = null,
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

  const goalsById = useMemo(
    () => new Map(goals.map((g) => [String(g._id || g.id), g])),
    [goals]
  );

  const tasksById = useMemo(
    () => new Map(tasks.map((t) => [String(t._id || t.id), t])),
    [tasks]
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
        if (indexed && (indexed.titleLower.includes(q) || indexed.searchLower.includes(q))) {
          return true;
        }
        if (n.title?.toLowerCase().includes(q)) return true;

        const gId = getLinkedEntityId(n.goal);
        const goalTitle =
          (gId ? goalsById.get(gId)?.title : null) ||
          (typeof n.goal === "object" ? n.goal?.title : null);
        if (goalTitle && goalTitle.toLowerCase().includes(q)) {
          return true;
        }

        const tId = getLinkedEntityId(n.task || n.taskId);
        const taskTitle =
          (tId ? tasksById.get(tId)?.title : null) ||
          (typeof n.task === "object" ? n.task?.title : null);
        if (taskTitle && taskTitle.toLowerCase().includes(q)) {
          return true;
        }

        return false;
      })
      .sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        return (
          new Date(b.updatedAt || b.createdAt || 0) -
          new Date(a.updatedAt || a.createdAt || 0)
        );
      });
  }, [notes, noteIndex, search, filterMode, goalsById, tasksById]);

  const { pinnedNotes, unpinnedNotes } = useMemo(() => {
    const pinnedList = [];
    const regularList = [];
    for (const n of filteredNotes) {
      if (n.pinned) pinnedList.push(n);
      else regularList.push(n);
    }
    return { pinnedNotes: pinnedList, unpinnedNotes: regularList };
  }, [filteredNotes]);

  const selectedNote = useMemo(() => {
    if (!selectedNoteId) return null;
    return notes.find((n) => String(n._id || n.id) === String(selectedNoteId)) || null;
  }, [notes, selectedNoteId]);

  const hasActiveFilter = Boolean(search.trim()) || filterMode !== "all";
  const showGroupedSections =
    filterMode === "all" && pinnedNotes.length > 0 && unpinnedNotes.length > 0;

  const renderNoteCard = (note) => {
    const noteId = note._id || note.id;
    const isSelected = String(noteId) === String(selectedNoteId || "");
    const goalId = getLinkedEntityId(note.goal);
    const taskId = getLinkedEntityId(note.task || note.taskId);
    const goalObj = goalId ? goalsById.get(goalId) || (typeof note.goal === "object" ? note.goal : null) : null;
    const taskObj = taskId ? tasksById.get(taskId) || (typeof note.task === "object" ? note.task : null) : null;
    const previewText = noteIndex.get(String(noteId))?.preview ?? "";

    return (
      <button
        key={noteId}
        type="button"
        onClick={() => onSelectNote(noteId)}
        aria-current={isSelected ? "true" : undefined}
        className={`w-full text-left p-3 rounded-xl border cursor-pointer transition-colors space-y-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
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
                isSelected ? "text-primary" : "text-card-foreground"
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
          <p className="text-xs text-muted-foreground/60 italic">Empty note</p>
        )}

        {(goalObj || taskObj) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {goalObj && (
              <Badge
                variant="secondary"
                className="text-[11px] font-medium justify-start max-w-[140px]"
              >
                <Target className="w-3 h-3 shrink-0 text-primary/80" />
                <span className="truncate min-w-0">{goalObj.title}</span>
              </Badge>
            )}
            {taskObj && (
              <Badge
                variant="outline"
                className="text-[11px] font-medium justify-start max-w-[165px]"
              >
                <Tag className="w-3 h-3 shrink-0 text-muted-foreground" />
                <span className="truncate min-w-0">{taskObj.title}</span>
              </Badge>
            )}
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-lg font-semibold text-foreground">
          Planning Notes
        </h2>
        <p className="text-sm text-muted-foreground">
          Capture context, scratchpads, and references for your tasks and goals.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Notes List Panel */}
        <div className="lg:col-span-5 xl:col-span-4 min-w-0">
          <Card
            data-testid="notes-list-card"
            className="border-border bg-card shadow-xs rounded-2xl overflow-hidden flex flex-col max-h-[60vh] lg:max-h-[calc(100vh-var(--titlebar-height,0px)-15.5rem)]"
          >
            {/* Search & Quick Filter Header */}
            <div className="p-3.5 border-b border-border/60 bg-muted/20 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  aria-label="Search notes"
                  placeholder="Search notes, goals, or tasks..."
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
            <div
              data-testid="notes-list-scroll"
              className="p-2.5 space-y-3 flex-1 min-h-0 overflow-y-auto custom-scrollbar"
            >
              {filteredNotes.length > 0 ? (
                showGroupedSections ? (
                  <>
                    <section aria-label="Pinned notes" className="space-y-2">
                      <div className="px-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <Pin className="w-3 h-3 text-primary" />
                        <span>Pinned ({pinnedNotes.length})</span>
                      </div>
                      <div className="space-y-2">
                        {pinnedNotes.map(renderNoteCard)}
                      </div>
                    </section>
                    <section aria-label="All other notes" className="space-y-2 pt-1 border-t border-border/50">
                      <div className="px-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        All Notes ({unpinnedNotes.length})
                      </div>
                      <div className="space-y-2">
                        {unpinnedNotes.map(renderNoteCard)}
                      </div>
                    </section>
                  </>
                ) : (
                  <div className="space-y-2">
                    {filteredNotes.map(renderNoteCard)}
                  </div>
                )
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
        <div className="lg:col-span-7 xl:col-span-8 min-w-0 space-y-4">
          {selectedNote ? (
            <NoteEditor
              key={selectedNote._id || selectedNote.id}
              note={selectedNote}
              goals={goals}
              tasks={tasks}
              onUpdateNote={onUpdateNote}
              onDeleteNote={onDeleteNote}
              isDeleting={Boolean(
                deletingNoteId &&
                  String(deletingNoteId) === String(selectedNote._id || selectedNote.id)
              )}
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
