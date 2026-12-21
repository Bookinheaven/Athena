import { useMemo } from 'react';
import {
  Users,
  Timer,
  Activity,
  RefreshCw,
  UserPlus,
  Database,
  ArrowUpRight,
  BarChart3,
  Clock,
  CheckCircle2,
  Wifi,
  Globe,
  Monitor,
  Compass,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatCard } from '../components/StatCard';
import { PresenceBadge, PresenceDot } from '../components/PresenceBadge';
import { formatDuration, formatTimestamp } from '../utils/formatters';
import { computeSessionMetrics, formatRelativeTime } from '../utils/sessionMetrics';
import { cn } from '@/lib/utils';

export function OverviewTab({
  stats,
  userSessions = [],
  sessionsSummary = null,
  activityData = null,
  lastLoginUsers = [],
  fetchUsers,
  onNavigateTab,
  onAddUser,
  onInspectUser,
}) {
  const metrics = useMemo(
    () => computeSessionMetrics(userSessions, sessionsSummary),
    [userSessions, sessionsSummary]
  );

  const presenceSummary = activityData?.presenceSummary || {
    working: 0,
    online: 0,
    idle: 0,
    offline: Math.max(0, (stats?.totalUsers || 0)),
    activeDevices: 0,
    signInsToday: 0,
  };

  const presenceUsers = activityData?.users || [];
  const signInHistory = activityData?.signInHistory || [];
  const liveCount = presenceSummary.working + presenceSummary.online + presenceSummary.idle;

  const maxDayMinutes = Math.max(1, ...metrics.daily.map((d) => d.minutes));
  const sevenDayTotalMinutes = metrics.daily.reduce((sum, d) => sum + d.minutes, 0);
  const sevenDayTotalSessions = metrics.daily.reduce((sum, d) => sum + d.count, 0);

  return (
    <div className="space-y-6 w-full">
      {/* Header Row with Live Presence Summary & Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Overview
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Workspace health, focus output, and real-time user presence across Athena.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5 rounded-xl border border-border/70 bg-card px-2.5 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-primary font-medium tabular-nums">
              <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
              {presenceSummary.working} working
            </span>
            <span className="text-border">·</span>
            <span className="inline-flex items-center gap-1.5 text-success font-medium tabular-nums">
              <span className="size-1.5 rounded-full bg-success" />
              {presenceSummary.online} online
            </span>
            <span className="text-border">·</span>
            <span className="inline-flex items-center gap-1.5 text-warning font-medium tabular-nums">
              <span className="size-1.5 rounded-full bg-warning" />
              {presenceSummary.idle} idle
            </span>
          </div>

          {onAddUser && (
            <Button size="sm" onClick={onAddUser} className="h-8 gap-1.5 text-xs">
              <UserPlus className="size-3.5" />
              Add User
            </Button>
          )}
          {onNavigateTab && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigateTab('developer-data')}
              className="h-8 gap-1.5 text-xs"
            >
              <Database className="size-3.5" />
              Dev Data
            </Button>
          )}
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          label="Total Users"
          value={stats.totalUsers}
          hint={`${stats.verifiedEmails ?? 0} verified · ${stats.activeUsers ?? 0} enabled`}
          icon={Users}
          color="info"
          onClick={onNavigateTab ? () => onNavigateTab('users') : undefined}
        />
        <StatCard
          label="Live Presence"
          value={liveCount}
          hint={`${presenceSummary.working} working · ${presenceSummary.online} online · ${presenceSummary.idle} idle`}
          icon={Wifi}
          color="success"
          onClick={onNavigateTab ? () => onNavigateTab('activity') : undefined}
        />
        <StatCard
          label="Focus Sessions"
          value={metrics.total}
          hint={`${metrics.totalHours}h total · avg ${formatDuration(metrics.avgSeconds)}`}
          icon={Timer}
          color="primary"
          onClick={onNavigateTab ? () => onNavigateTab('user-sessions') : undefined}
        />
        <StatCard
          label="Completion Rate"
          value={`${metrics.completionRate}%`}
          hint={`${metrics.completed} done · ${metrics.abandoned} abandoned · ${metrics.active} live`}
          icon={CheckCircle2}
          color="warning"
          onClick={onNavigateTab ? () => onNavigateTab('user-sessions') : undefined}
        />
      </div>

      {/* Analytics Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* 7-Day Activity Chart */}
        <section className="xl:col-span-8 rounded-2xl border border-border/70 bg-card p-5 flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <BarChart3 className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  7-Day Focus Activity
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Daily focus minutes captured across all accounts
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span className="text-muted-foreground">
                <span className="font-semibold text-foreground">{sevenDayTotalMinutes}m</span> logged
              </span>
              <span className="text-border">·</span>
              <span className="text-muted-foreground">
                <span className="font-semibold text-foreground">{sevenDayTotalSessions}</span> sessions
              </span>
            </div>
          </div>

          {/* Modern thin-bar chart with subtle horizontal gridlines */}
          <div className="relative pt-4 pb-1">
            {/* Horizontal guide lines */}
            <div className="pointer-events-none absolute inset-x-0 top-6 bottom-11 flex flex-col justify-between">
              <div className="border-b border-dashed border-border/50" />
              <div className="border-b border-dashed border-border/35" />
              <div className="border-b border-border/70" />
            </div>

            <div className="relative grid grid-cols-7 gap-2 sm:gap-4 items-end h-44">
              {metrics.daily.map((day) => {
                const barPct =
                  day.minutes > 0 ? Math.max(8, Math.round((day.minutes / maxDayMinutes) * 100)) : 0;
                return (
                  <div
                    key={day.key}
                    className="group flex flex-col items-center h-full justify-end"
                    title={`${day.dateLabel}: ${day.minutes}m (${day.count} session${day.count === 1 ? '' : 's'})`}
                  >
                    <span className="mb-1.5 text-[11px] font-medium tabular-nums text-muted-foreground group-hover:text-foreground motion-safe:transition-colors">
                      {day.minutes > 0 ? `${day.minutes}m` : '—'}
                    </span>

                    <div className="w-full flex-1 flex items-end justify-center pb-0.5">
                      {day.minutes > 0 ? (
                        <div
                          className={cn(
                            'w-full max-w-[44px] rounded-t-md motion-safe:transition-all',
                            day.isToday
                              ? 'bg-primary shadow-sm'
                              : 'bg-primary/70 group-hover:bg-primary'
                          )}
                          style={{ height: `${barPct}%` }}
                        />
                      ) : (
                        <div className="w-full max-w-[44px] h-[3px] rounded-full bg-border/60" />
                      )}
                    </div>

                    <div className="mt-2 text-center leading-tight">
                      <p
                        className={cn(
                          'text-[11px] font-medium',
                          day.isToday ? 'text-primary font-semibold' : 'text-foreground/80'
                        )}
                      >
                        {day.label}
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums hidden sm:block">
                        {day.dateLabel}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Session Outcomes */}
        <section className="xl:col-span-4 rounded-2xl border border-border/70 bg-card p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Session Outcomes
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  {metrics.total} total sessions tracked
                </p>
              </div>
              <span className="rounded-lg border border-border/60 bg-secondary/40 px-2 py-1 text-[11px] font-medium text-foreground tabular-nums">
                Avg {metrics.avgFocus}/5
              </span>
            </div>

            {/* Mutually exclusive proportion bar summing to 100% */}
            <div className="space-y-2">
              <div
                className="h-3 w-full rounded-full bg-secondary overflow-hidden flex"
                role="img"
                aria-label={`Session outcomes: ${metrics.completed} completed, ${metrics.active} active, ${metrics.abandoned} abandoned`}
              >
                {metrics.completed > 0 && (
                  <div
                    className="h-full shrink-0 motion-safe:transition-all"
                    style={{
                      width: `${metrics.completedPct}%`,
                      backgroundColor: 'var(--success)',
                    }}
                    title={`Completed: ${metrics.completed} (${Math.round(metrics.completedPct)}%)`}
                  />
                )}
                {metrics.active > 0 && (
                  <div
                    className="h-full shrink-0 motion-safe:transition-all"
                    style={{
                      width: `${metrics.activePct}%`,
                      backgroundColor: 'var(--info)',
                    }}
                    title={`Active: ${metrics.active} (${Math.round(metrics.activePct)}%)`}
                  />
                )}
                {metrics.abandoned > 0 && (
                  <div
                    className="h-full shrink-0 motion-safe:transition-all"
                    style={{
                      width: `${metrics.abandonedPct}%`,
                      backgroundColor: 'var(--destructive)',
                    }}
                    title={`Abandoned: ${metrics.abandoned} (${Math.round(metrics.abandonedPct)}%)`}
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>{Math.round(metrics.completedPct)}% completed</span>
                <span>{Math.round(metrics.abandonedPct)}% abandoned</span>
              </div>
            </div>

            <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-secondary/20">
              {[
                { label: 'Completed', count: metrics.completed, pct: metrics.completedPct, color: 'bg-success', text: 'text-success' },
                { label: 'Active now', count: metrics.active, pct: metrics.activePct, color: 'bg-info', text: 'text-info' },
                { label: 'Abandoned', count: metrics.abandoned, pct: metrics.abandonedPct, color: 'bg-destructive', text: 'text-destructive' },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span className={cn('size-2 rounded-full shrink-0', row.color)} />
                    {row.label}
                  </span>
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className={cn('font-bold', row.text)}>{row.count}</span>
                    <span className="w-9 text-right text-[11px] text-muted-foreground">
                      {Math.round(row.pct)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => onNavigateTab?.('user-sessions')}
            className="w-full h-8 justify-between text-xs"
          >
            <span>Inspect all sessions</span>
            <ArrowUpRight className="size-3.5" />
          </Button>
        </section>
      </div>

      {/* Bottom Row: Live Presence + Recent Sign-In Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Live Presence */}
        <section className="xl:col-span-6 rounded-2xl border border-border/70 bg-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-success/10 text-success">
                <Wifi className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Live Presence
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Working, online, idle, and offline workspace status
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={fetchUsers}
                className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className="size-3.5" />
                Refresh
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigateTab?.('activity')}
                className="h-8 gap-1 px-2.5 text-xs"
              >
                Activity
                <ArrowUpRight className="size-3.5" />
              </Button>
            </div>
          </div>

          {presenceUsers.length > 0 ? (
            <div className="divide-y divide-border/45">
              {presenceUsers.slice(0, 6).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => onInspectUser?.(u)}
                  className="w-full group flex items-center gap-3 px-5 py-3 text-left motion-safe:transition-colors hover:bg-secondary/35 cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 text-primary text-xs font-bold border border-primary/20">
                      {(u.fullName || u.username || 'U').charAt(0).toUpperCase()}
                    </div>
                    <PresenceDot
                      status={u.presenceStatus}
                      className="absolute -bottom-0.5 -right-0.5 size-2.5"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground leading-tight group-hover:text-primary motion-safe:transition-colors">
                      {u.fullName || u.username}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                      {u.presenceStatus === 'working' && u.activeTaskTitle ? (
                        <>
                          <Timer className="size-3 text-primary shrink-0" />
                          <span className="truncate">{u.activeTaskTitle}</span>
                        </>
                      ) : u.routeLabel && u.presenceStatus !== 'offline' ? (
                        <>
                          <Compass className="size-3 shrink-0" />
                          <span>Viewing {u.routeLabel}</span>
                        </>
                      ) : (
                        <span>Last seen {formatRelativeTime(u.lastSeenAt)}</span>
                      )}
                    </p>
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    <PresenceBadge status={u.presenceStatus} />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Users className="mb-2 size-7 opacity-30" />
              <p className="text-xs font-medium text-foreground">No presence records yet</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Live user states will appear as users open the workspace.
              </p>
            </div>
          )}
        </section>

        {/* Recent Sign-Ins */}
        <section className="xl:col-span-6 rounded-2xl border border-border/70 bg-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground">
                <Activity className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Recent Sign-Ins
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  {presenceSummary.signInsToday} today · {presenceSummary.activeDevices} active device sessions
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigateTab?.('activity')}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              Full log
              <ArrowUpRight className="size-3.5" />
            </Button>
          </div>

          {signInHistory.length > 0 ? (
            <div className="divide-y divide-border/45">
              {signInHistory.slice(0, 6).map((s) => (
                <div
                  key={s.id}
                  className="flex items-center gap-3 px-5 py-3"
                >
                  <span className="flex size-8 items-center justify-center rounded-lg bg-secondary/70 border border-border/50 shrink-0">
                    {s.clientType === 'electron' ? (
                      <Monitor className="size-4 text-info" />
                    ) : (
                      <Globe className="size-4 text-muted-foreground" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground leading-tight">
                      {s.userName}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {s.deviceLabel || (s.clientType === 'electron' ? 'Desktop app' : 'Web browser')}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                        s.state === 'active'
                          ? 'bg-success/10 text-success border-success/25'
                          : 'bg-secondary text-muted-foreground border-border/60'
                      )}
                    >
                      {s.state === 'active' ? 'Active' : s.state === 'signed_out' ? 'Signed out' : s.state}
                    </span>
                    <p className="text-[10px] text-muted-foreground tabular-nums mt-0.5 flex items-center justify-end gap-1">
                      <Clock className="size-2.5" />
                      {formatTimestamp(s.createdAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : lastLoginUsers.length > 0 ? (
            <div className="divide-y divide-border/45">
              {lastLoginUsers.slice(0, 6).map((u) => (
                <button
                  key={u.id || u._id}
                  type="button"
                  onClick={() => onInspectUser?.(u)}
                  className="w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-secondary/35 motion-safe:transition-colors cursor-pointer"
                >
                  <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 text-primary text-xs font-bold border border-primary/20 shrink-0">
                    {(u.fullName || u.username || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground leading-tight">
                      {u.fullName || u.username}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">@{u.username} · {u.email}</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                    {formatTimestamp(u.lastLogin)}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Activity className="mb-2 size-7 opacity-30" />
              <p className="text-xs font-medium text-foreground">No sign-in records yet</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Logins from web and desktop clients will appear here automatically.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default OverviewTab;
