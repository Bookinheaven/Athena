import { useState, useMemo } from 'react';
import {
  Activity,
  Monitor,
  Globe,
  RefreshCw,
  Search,
  ShieldOff,
  Clock,
  LogIn,
  Timer,
  Wifi,
  Coffee,
  WifiOff,
  Zap,
  ChevronLeft,
  ChevronRight,
  Eye,
  Compass,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { StatCard } from '../components/StatCard';
import { PresenceBadge, PresenceDot } from '../components/PresenceBadge';
import { formatRelativeTime } from '../utils/sessionMetrics';
import { formatTimestamp } from '../utils/formatters';
import { cn } from '@/lib/utils';

const STATE_BADGE_MAP = {
  active: { label: 'Active session', cls: 'bg-success/12 text-success border-success/25' },
  signed_out: { label: 'Signed out', cls: 'bg-secondary text-muted-foreground border-border/60' },
  revoked: { label: 'Revoked', cls: 'bg-destructive/12 text-destructive border-destructive/25' },
  expired: { label: 'Expired', cls: 'bg-warning/12 text-warning border-warning/25' },
};

const REVOKE_REASON_LABELS = {
  logout: 'User signed out',
  logout_all: 'Signed out all devices',
  admin_revoked: 'Revoked by admin',
  admin_deactivated: 'Account deactivated',
  role_change: 'Role changed',
  admin_password_reset: 'Password reset',
  user_revoked_device: 'Removed by user',
  expired: 'Session expired',
};

const HISTORY_STATUS_OPTIONS = [
  { value: 'all', label: 'All states' },
  { value: 'active', label: 'Active only' },
  { value: 'signed_out', label: 'Signed out' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'expired', label: 'Expired' },
];

const CLIENT_TYPE_OPTIONS = [
  { value: 'all', label: 'All clients' },
  { value: 'web', label: 'Web browser' },
  { value: 'electron', label: 'Desktop app' },
];

export function ActivityTab({
  activityData,
  isLoading = false,
  error = '',
  currentUserId = null,
  onRefresh,
  onInspectUser,
  onRevokeSession,
  historyFilters,
  onChangeHistoryFilters,
}) {
  const [presenceFilter, setPresenceFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [revokingId, setRevokingId] = useState(null);

  const summary = activityData?.presenceSummary || {
    working: 0,
    online: 0,
    idle: 0,
    offline: 0,
    activeDevices: 0,
    signInsToday: 0,
  };
  const presenceUsers = useMemo(() => activityData?.users || [], [activityData?.users]);
  const signInHistory = useMemo(
    () => activityData?.signInHistory || [],
    [activityData?.signInHistory]
  );
  const pagination = activityData?.pagination || null;

  const filteredPresenceUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return presenceUsers.filter((u) => {
      if (presenceFilter !== 'all' && u.presenceStatus !== presenceFilter) return false;
      if (q) {
        const hit =
          (u.fullName || '').toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.routeLabel || '').toLowerCase().includes(q) ||
          (u.activeTaskTitle || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [presenceUsers, presenceFilter, searchQuery]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return signInHistory;
    return signInHistory.filter(
      (s) =>
        (s.userName || '').toLowerCase().includes(q) ||
        (s.username || '').toLowerCase().includes(q) ||
        (s.userEmail || '').toLowerCase().includes(q) ||
        (s.deviceLabel || '').toLowerCase().includes(q)
    );
  }, [signInHistory, searchQuery]);

  const handleRevoke = async (sessionId) => {
    if (!onRevokeSession || !sessionId) return;
    if (!window.confirm('Revoke this active device session and sign the user out on that device?')) {
      return;
    }
    setRevokingId(sessionId);
    try {
      await onRevokeSession(sessionId);
    } finally {
      setRevokingId(null);
    }
  };

  const activeStatusLabel =
    HISTORY_STATUS_OPTIONS.find((o) => o.value === (historyFilters?.status || 'all'))?.label ||
    'All states';
  const activeClientLabel =
    CLIENT_TYPE_OPTIONS.find((o) => o.value === (historyFilters?.clientType || 'all'))?.label ||
    'All clients';

  return (
    <div className="space-y-6 w-full">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Activity &amp; Presence
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Monitor who is working, online, idle, or offline, and audit sign-in sessions across devices.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activityData?.generatedAt && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
              <Clock className="size-3.5" />
              Updated {formatRelativeTime(activityData.generatedAt)}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={isLoading}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={cn('size-3.5', isLoading && 'motion-safe:animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive flex items-center justify-between gap-3">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={onRefresh} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        <StatCard
          label="Working Now"
          value={summary.working}
          hint="In active focus session"
          icon={Zap}
          color="primary"
          onClick={() => setPresenceFilter(presenceFilter === 'working' ? 'all' : 'working')}
        />
        <StatCard
          label="Online"
          value={summary.online}
          hint="Active in last 2 min"
          icon={Wifi}
          color="success"
          onClick={() => setPresenceFilter(presenceFilter === 'online' ? 'all' : 'online')}
        />
        <StatCard
          label="Idle"
          value={summary.idle}
          hint="Away or inactive (2–10m)"
          icon={Coffee}
          color="warning"
          onClick={() => setPresenceFilter(presenceFilter === 'idle' ? 'all' : 'idle')}
        />
        <StatCard
          label="Offline"
          value={summary.offline}
          hint="No recent heartbeat"
          icon={WifiOff}
          color="info"
          onClick={() => setPresenceFilter(presenceFilter === 'offline' ? 'all' : 'offline')}
        />
        <StatCard
          label="Sign-Ins Today"
          value={summary.signInsToday}
          hint={`${summary.activeDevices} active device${summary.activeDevices === 1 ? '' : 's'}`}
          icon={LogIn}
          color="primary"
        />
      </div>

      {/* Shared Search + Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search user, email, page, task, or device..."
            className="h-9 pl-9 text-xs bg-card border-border/70 rounded-xl"
          />
        </div>

        <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Filter by presence status">
          {[
            { id: 'all', label: `All (${presenceUsers.length})` },
            { id: 'working', label: `Working (${summary.working})` },
            { id: 'online', label: `Online (${summary.online})` },
            { id: 'idle', label: `Idle (${summary.idle})` },
            { id: 'offline', label: `Offline (${summary.offline})` },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={presenceFilter === opt.id}
              onClick={() => setPresenceFilter(opt.id)}
              className={cn(
                'px-2.5 py-1.5 rounded-lg text-[11px] font-medium motion-safe:transition-colors cursor-pointer border',
                presenceFilter === opt.id
                  ? 'bg-primary/12 text-primary border-primary/30'
                  : 'bg-card text-muted-foreground border-border/60 hover:text-foreground hover:bg-secondary/40'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Presence Table */}
      <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Activity className="size-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-foreground leading-tight">Live User Presence</h2>
              <p className="text-[11px] text-muted-foreground">
                Real-time state derived from heartbeats, active focus timers, and signed-in devices.
              </p>
            </div>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {filteredPresenceUsers.length} user{filteredPresenceUsers.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-secondary/15">
                {['User', 'Status', 'Current Activity', 'Client / Device', 'Last Seen', 'Last Sign-In', ''].map((h, i) => (
                  <th
                    key={i}
                    className={cn(
                      'px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap',
                      i === 6 && 'text-right'
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/45">
              {filteredPresenceUsers.length > 0 ? (
                filteredPresenceUsers.map((u) => {
                  const isSelf = currentUserId && u.id === currentUserId;
                  return (
                    <tr
                      key={u.id}
                      className="group hover:bg-secondary/25 motion-safe:transition-colors"
                    >
                      <td className="px-5 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 text-primary text-xs font-bold border border-primary/20">
                              {(u.fullName || u.username || 'U').charAt(0).toUpperCase()}
                            </div>
                            <PresenceDot
                              status={u.presenceStatus}
                              className="absolute -bottom-0.5 -right-0.5 size-2.5"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-semibold text-foreground leading-tight">
                                {u.fullName || u.username}
                              </span>
                              {isSelf && (
                                <span className="rounded bg-primary/12 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                                  You
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground">@{u.username}</p>
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap">
                        <PresenceBadge
                          status={u.presenceStatus}
                          detail={u.activeTaskTitle || u.routeLabel}
                        />
                      </td>

                      <td className="px-5 py-3">
                        {u.presenceStatus === 'working' && u.activeTaskTitle ? (
                          <div className="flex items-center gap-1.5 text-xs text-foreground max-w-[260px]">
                            <Timer className="size-3.5 text-primary shrink-0" />
                            <span className="truncate font-medium">{u.activeTaskTitle}</span>
                          </div>
                        ) : u.routeLabel && u.presenceStatus !== 'offline' ? (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Compass className="size-3.5 shrink-0" />
                            <span>Viewing {u.routeLabel}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground/60">—</span>
                        )}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap">
                        {u.deviceLabel || u.clientType ? (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            {u.clientType === 'electron' ? (
                              <Monitor className="size-3.5 shrink-0 text-info" />
                            ) : (
                              <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span>{u.deviceLabel || (u.clientType === 'electron' ? 'Desktop Client' : 'Web Browser')}</span>
                            {u.activeDeviceCount > 1 && (
                              <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground tabular-nums">
                                +{u.activeDeviceCount - 1}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground/60">—</span>
                        )}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {formatRelativeTime(u.lastSeenAt)}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {u.lastLogin ? formatTimestamp(u.lastLogin) : 'Never'}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onInspectUser?.(u)}
                          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <Eye className="size-3.5" />
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="7" className="py-12 text-center text-xs text-muted-foreground">
                    {isLoading ? 'Loading live user presence...' : 'No users match this presence filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Durable Sign-In History */}
      <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground">
              <LogIn className="size-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-foreground leading-tight">
                Sign-In &amp; Device Sessions
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Durable login records from web and desktop clients with one-click session revocation.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={historyFilters?.status || 'all'}
              items={HISTORY_STATUS_OPTIONS}
              onValueChange={(val) => onChangeHistoryFilters?.({ ...historyFilters, status: val, page: 1 })}
            >
              <SelectTrigger aria-label="Filter sign-in state" className="h-8 w-[140px] text-xs">
                <SelectValue>{activeStatusLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {HISTORY_STATUS_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={historyFilters?.clientType || 'all'}
              items={CLIENT_TYPE_OPTIONS}
              onValueChange={(val) => onChangeHistoryFilters?.({ ...historyFilters, clientType: val, page: 1 })}
            >
              <SelectTrigger aria-label="Filter client type" className="h-8 w-[140px] text-xs">
                <SelectValue>{activeClientLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {CLIENT_TYPE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-secondary/15">
                {['User', 'Device', 'Signed In', 'Last Active', 'Session State', 'Details', ''].map((h, i) => (
                  <th
                    key={i}
                    className={cn(
                      'px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap',
                      i === 6 && 'text-right'
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/45">
              {filteredHistory.length > 0 ? (
                filteredHistory.map((item) => {
                  const badge = STATE_BADGE_MAP[item.state] || STATE_BADGE_MAP.expired;
                  const reasonText = item.revokeReason
                    ? REVOKE_REASON_LABELS[item.revokeReason] || item.revokeReason
                    : item.rememberMe
                    ? 'Keep signed in'
                    : 'Standard session';

                  return (
                    <tr key={item.id} className="hover:bg-secondary/25 motion-safe:transition-colors">
                      <td className="px-5 py-3 whitespace-nowrap">
                        <p className="text-xs font-semibold text-foreground">{item.userName}</p>
                        <p className="text-[11px] text-muted-foreground">{item.userEmail}</p>
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-xs text-foreground">
                          {item.clientType === 'electron' ? (
                            <Monitor className="size-3.5 text-info shrink-0" />
                          ) : (
                            <Globe className="size-3.5 text-muted-foreground shrink-0" />
                          )}
                          <span>{item.deviceLabel || 'Unknown device'}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground capitalize pl-5">
                          {item.clientType === 'electron' ? 'Desktop app' : 'Web browser'}
                        </p>
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {formatTimestamp(item.createdAt)}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {formatRelativeTime(item.lastActiveAt)}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                            badge.cls
                          )}
                        >
                          {item.state === 'active' && (
                            <span className="size-1.5 rounded-full bg-success motion-safe:animate-pulse" />
                          )}
                          {badge.label}
                        </span>
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-xs text-muted-foreground">
                        {reasonText}
                      </td>

                      <td className="px-5 py-3 whitespace-nowrap text-right">
                        {item.state === 'active' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={revokingId === item.id}
                            onClick={() => handleRevoke(item.id)}
                            className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                          >
                            <ShieldOff className="size-3.5" />
                            {revokingId === item.id ? 'Revoking...' : 'Revoke'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="7" className="py-12 text-center text-xs text-muted-foreground">
                    {isLoading
                      ? 'Loading sign-in history...'
                      : 'No sign-in records match your current filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border/60 bg-secondary/15 px-5 py-2.5">
            <span className="text-xs text-muted-foreground tabular-nums">
              Page <span className="font-semibold text-foreground">{pagination.page}</span> of{' '}
              <span className="font-semibold text-foreground">{pagination.totalPages}</span> ({pagination.total} records)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pagination.hasPrevPage || isLoading}
                onClick={() => onChangeHistoryFilters?.({ ...historyFilters, page: pagination.page - 1 })}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                <ChevronLeft className="size-3.5" />
                Prev
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pagination.hasNextPage || isLoading}
                onClick={() => onChangeHistoryFilters?.({ ...historyFilters, page: pagination.page + 1 })}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                Next
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default ActivityTab;
