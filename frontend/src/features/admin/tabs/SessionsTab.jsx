import React, { useState, useMemo } from 'react';
import {
  CheckCircle,
  Timer,
  Zap,
  XCircle,
  Search,
  User,
  X,
  Download,
  FileText,
  ArrowUpDown,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { formatDuration, formatTimestamp } from '../utils/formatters';
import { getSessionOutcome } from '../utils/sessionMetrics';
import { MoodIcon } from '../components/MoodIcon';
import { cn } from '@/lib/utils';

const StatusBadge = ({ status }) => {
  const config = {
    active: {
      icon: Zap,
      text: 'Active',
      cls: 'bg-success/10 text-success border-success/25',
      pulse: true,
    },
    completed: {
      icon: CheckCircle,
      text: 'Completed',
      cls: 'bg-info/10 text-info border-info/25',
      pulse: false,
    },
    abandoned: {
      icon: XCircle,
      text: 'Abandoned',
      cls: 'bg-destructive/10 text-destructive border-destructive/25',
      pulse: false,
    },
  };
  const c = config[status] || config.completed;
  const Icon = c.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border',
        c.cls
      )}
    >
      {c.pulse ? (
        <span className="size-1.5 rounded-full bg-success motion-safe:animate-pulse" />
      ) : (
        <Icon className="size-2.5" />
      )}
      {c.text}
    </span>
  );
};

function exportSessionsCsv(rows = []) {
  if (typeof document === 'undefined' || rows.length === 0) return;
  const headers = ['User', 'Title', 'Status', 'Duration (s)', 'Breaks', 'Tasks', 'Focus Rating', 'Started At'];
  const escape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map((s) =>
      [
        s.userName,
        s.title,
        s.status,
        s.totalDuration,
        s.breaksNumber,
        Array.isArray(s.todos) ? s.todos.length : 0,
        s.focus ?? '',
        s.timestamp ?? '',
      ]
        .map(escape)
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `athena-sessions-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'longest', label: 'Longest duration' },
  { value: 'highest_focus', label: 'Highest focus rating' },
];

export function SessionsTab({
  userSessions = [],
  users = [],
  selectedUserId = null,
  onSelectUserId,
  setSelectedSession,
  setShowSessionDetails,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');

  const userOptions = useMemo(
    () => [
      { value: '__all__', label: `All Users (${users.length})` },
      ...users.map((u) => ({
        value: u.id || u._id,
        label: `${u.fullName || u.username} (@${u.username})`,
      })),
    ],
    [users]
  );

  const filteredSessions = useMemo(() => {
    const filtered = userSessions.filter((s) => {
      if (selectedUserId && s.userId !== selectedUserId) return false;
      const outcome = getSessionOutcome(s);
      if (statusFilter !== 'all' && outcome !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = s.title && s.title.toLowerCase().includes(q);
        const matchesUser = s.userName && s.userName.toLowerCase().includes(q);
        const matchesEmail = s.userEmail && s.userEmail.toLowerCase().includes(q);
        const matchesNotes =
          typeof s.distractions === 'string' && s.distractions.toLowerCase().includes(q);
        if (!matchesTitle && !matchesUser && !matchesEmail && !matchesNotes) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'oldest') {
        return new Date(a.timestamp || 0) - new Date(b.timestamp || 0);
      }
      if (sortBy === 'longest') {
        return (b.totalDuration || 0) - (a.totalDuration || 0);
      }
      if (sortBy === 'highest_focus') {
        return (Number(b.focus) || 0) - (Number(a.focus) || 0);
      }
      return new Date(b.timestamp || 0) - new Date(a.timestamp || 0);
    });
  }, [userSessions, selectedUserId, statusFilter, searchQuery, sortBy]);

  const summary = useMemo(() => {
    const active = filteredSessions.filter((s) => getSessionOutcome(s) === 'active').length;
    const done = filteredSessions.filter((s) => getSessionOutcome(s) === 'completed').length;
    const totalSecs = filteredSessions.reduce((acc, s) => acc + (s.totalDuration || 0), 0);
    const avgSecs = filteredSessions.length > 0 ? Math.round(totalSecs / filteredSessions.length) : 0;
    const ratings = filteredSessions
      .map((s) => Number(s.focus))
      .filter((r) => Number.isFinite(r) && r > 0);
    const avgRating =
      ratings.length > 0 ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : '—';
    return { active, done, totalHours: (totalSecs / 3600).toFixed(1), avgSecs, avgRating };
  }, [filteredSessions]);

  const selectedUserObj = users.find((u) => (u.id || u._id) === selectedUserId);
  const activeSortLabel = SORT_OPTIONS.find((o) => o.value === sortBy)?.label || 'Newest first';
  const activeUserLabel =
    selectedUserObj
      ? `${selectedUserObj.fullName || selectedUserObj.username} (@${selectedUserObj.username})`
      : `All Users (${users.length})`;

  return (
    <div className="space-y-5 w-full">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">Sessions</h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Inspect focus sessions, durations, outcomes, focus ratings, and reflections.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={filteredSessions.length === 0}
          onClick={() => exportSessionsCsv(filteredSessions)}
          className="h-8 gap-1.5 text-xs"
        >
          <Download className="size-3.5" />
          Export CSV
        </Button>
      </div>

      {/* Toolbar */}
      <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search */}
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              type="text"
              placeholder="Search title, user, email, or reflections..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 pl-8 text-xs bg-background border-border/70 rounded-lg"
            />
          </div>

          {/* Themed User Filter */}
          <div className="flex items-center gap-1.5">
            <User className="size-3.5 text-muted-foreground shrink-0 hidden sm:block" />
            <Select
              value={selectedUserId || '__all__'}
              items={userOptions}
              onValueChange={(val) => onSelectUserId?.(val === '__all__' ? null : val)}
            >
              <SelectTrigger aria-label="Filter by user" className="h-8 w-[190px] text-xs">
                <SelectValue>{activeUserLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {userOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Sort */}
          <div className="flex items-center gap-1.5">
            <ArrowUpDown className="size-3.5 text-muted-foreground shrink-0 hidden sm:block" />
            <Select value={sortBy} items={SORT_OPTIONS} onValueChange={setSortBy}>
              <SelectTrigger aria-label="Sort sessions" className="h-8 w-[160px] text-xs">
                <SelectValue>{activeSortLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={filteredSessions.length === 0}
            onClick={() => exportSessionsCsv(filteredSessions)}
            className="h-8 gap-1.5 text-xs"
          >
            <Download className="size-3.5" />
            Export CSV
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1 text-[11px]" role="group" aria-label="Filter by session status">
            {[
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active' },
              { id: 'completed', label: 'Completed' },
              { id: 'abandoned', label: 'Abandoned' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                aria-pressed={statusFilter === st.id}
                onClick={() => setStatusFilter(st.id)}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-medium motion-safe:transition-colors cursor-pointer border',
                  statusFilter === st.id
                    ? 'bg-primary/12 text-primary border-primary/25'
                    : 'bg-background/60 text-muted-foreground border-border/50 hover:text-foreground'
                )}
              >
                {st.label}
              </button>
            ))}
          </div>

          {selectedUserObj && (
            <Badge variant="secondary" className="gap-1.5 py-0.5 px-2 bg-primary/10 text-primary border-primary/20">
              <span>{selectedUserObj.fullName || selectedUserObj.username}</span>
              <button
                type="button"
                onClick={() => onSelectUserId?.(null)}
                className="hover:text-destructive cursor-pointer"
                aria-label="Clear user filter"
              >
                <X className="size-3" />
              </button>
            </Badge>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Matching</p>
          <p className="text-base font-bold text-foreground tabular-nums">
            {filteredSessions.length}{' '}
            <span className="text-[11px] font-medium text-success">({summary.active} live)</span>
          </p>
        </div>
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Total Focus</p>
          <p className="text-base font-bold text-foreground tabular-nums">{summary.totalHours}h</p>
        </div>
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Avg Duration</p>
          <p className="text-base font-bold text-foreground tabular-nums">{formatDuration(summary.avgSecs)}</p>
        </div>
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Avg Focus Score</p>
          <p className="text-base font-bold text-foreground tabular-nums">{summary.avgRating} / 5</p>
        </div>
      </div>

      {/* Sessions List */}
      {filteredSessions.length > 0 ? (
        <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
          <div className="divide-y divide-border/45">
            {filteredSessions.map((session, i) => {
              const hasNotes =
                (Array.isArray(session.notes) && session.notes.length > 0) ||
                (typeof session.notes === 'string' && session.notes.trim().length > 0) ||
                (typeof session.distractions === 'string' && session.distractions.trim().length > 0);
              return (
                <button
                  key={session.id || i}
                  type="button"
                  onClick={() => {
                    setSelectedSession?.(session);
                    setShowSessionDetails?.(true);
                  }}
                  className="w-full group flex items-center gap-3.5 px-4 sm:px-5 py-3 text-left motion-safe:transition-colors hover:bg-secondary/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="w-6 shrink-0 text-[11px] text-muted-foreground/60 tabular-nums">
                    {String(i + 1).padStart(2, '0')}
                  </span>

                  <div className="relative shrink-0">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 text-primary text-xs font-bold border border-primary/20">
                      {session.userName ? session.userName.charAt(0).toUpperCase() : '?'}
                    </div>
                    {session.status === 'active' && (
                      <span className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full border-2 border-card bg-success" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground leading-tight group-hover:text-primary motion-safe:transition-colors">
                        {session.title || 'Focus Session'}
                      </p>
                      {hasNotes && (
                        <FileText
                          className="size-3 text-muted-foreground/70 shrink-0"
                          aria-label="Has notes or reflection"
                        />
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {session.userName || 'Anonymous User'}
                    </p>
                  </div>

                  <div className="hidden sm:flex items-center gap-5 shrink-0 text-center">
                    <div>
                      <p className="text-xs font-semibold text-foreground tabular-nums">
                        {formatDuration(session.totalDuration)}
                      </p>
                      <p className="text-[10px] text-muted-foreground">duration</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground tabular-nums">
                        {session.breaksNumber}
                      </p>
                      <p className="text-[10px] text-muted-foreground">breaks</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground tabular-nums">
                        {Array.isArray(session.todos) ? session.todos.length : 0}
                      </p>
                      <p className="text-[10px] text-muted-foreground">tasks</p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    <StatusBadge status={getSessionOutcome(session)} />
                  </div>

                  <span className="hidden lg:block shrink-0 text-[11px] text-muted-foreground tabular-nums w-[125px] text-right">
                    {formatTimestamp(session.timestamp)}
                  </span>

                  {session.mood && (
                    <div className="shrink-0">
                      <MoodIcon mood={session.mood} />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border/60 bg-card py-16">
          <Timer className="mb-3 size-8 text-muted-foreground/25" />
          <p className="text-sm font-medium text-foreground">No sessions found</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Try adjusting your search, status, or user filter.
          </p>
          {selectedUserId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSelectUserId?.(null)}
              className="mt-3 text-xs"
            >
              Clear user filter
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export default SessionsTab;
