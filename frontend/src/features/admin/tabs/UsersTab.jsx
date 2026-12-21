import { useState, useMemo } from 'react';
import {
  Search,
  CheckCircle,
  XCircle,
  Eye,
  Edit,
  Trash2,
  AlertCircle,
  ShieldCheck,
  User,
  Timer,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Download,
  UserCheck,
  UserX,
  UserPlus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PresenceBadge, PresenceDot } from '../components/PresenceBadge';
import { formatRelativeTime } from '../utils/sessionMetrics';
import { cn } from '@/lib/utils';
import { PLACEHOLDERS } from '@/constants/placeholders.js';

const RoleBadge = ({ type }) => {
  const isAdmin = type === 'admin';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize border',
        isAdmin
          ? 'bg-primary/10 text-primary border-primary/25'
          : 'bg-secondary/70 text-muted-foreground border-border/60'
      )}
    >
      {isAdmin ? <ShieldCheck className="size-3" /> : <User className="size-3" />}
      {type || 'user'}
    </span>
  );
};

const StatusPill = ({ verified, active }) => (
  <div className="flex items-center gap-1.5 flex-wrap">
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border',
        verified
          ? 'bg-success/10 text-success border-success/25'
          : 'bg-destructive/10 text-destructive border-destructive/25'
      )}
    >
      {verified ? <CheckCircle className="size-2.5" /> : <XCircle className="size-2.5" />}
      {verified ? 'Verified' : 'Unverified'}
    </span>
    {!active && (
      <span
        title="Disabled account"
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border bg-muted text-muted-foreground border-border/60"
      >
        Disabled
      </span>
    )}
  </div>
);

function exportUsersCsv(rows = []) {
  if (typeof document === 'undefined' || rows.length === 0) return;
  const headers = ['Username', 'Full Name', 'Email', 'Role', 'Presence', 'Verified', 'Active', 'Last Seen', 'Last Login'];
  const escape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map((u) =>
      [
        u.username,
        u.fullName,
        u.email,
        u.type || u.accountType || 'user',
        u.presenceStatus || 'offline',
        u.isEmailVerified ? 'yes' : 'no',
        u.isActive ? 'yes' : 'no',
        u.lastSeenAt || '',
        u.lastLogin || '',
      ]
        .map(escape)
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `athena-users-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function UsersTab({
  searchQuery,
  setSearchQuery,
  filteredUsers = [],
  presenceMap = null,
  currentUserId = null,
  pagination = null,
  isLoading = false,
  error = '',
  onRetry,
  onPageChange,
  onAddUser,
  setSelectedUser,
  setShowUserDetails,
  onViewUserSessions,
  handleEditUser,
  handleDeleteUser,
  onToggleUserActive,
}) {
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [presenceFilter, setPresenceFilter] = useState('all');

  const enrichedUsers = useMemo(() => {
    return filteredUsers.map((u) => {
      const id = u.id || u._id;
      const p = presenceMap?.get?.(id);
      if (!p) return u;
      return {
        ...u,
        presenceStatus: p.presenceStatus || u.presenceStatus || 'offline',
        routeLabel: p.routeLabel || u.routeLabel || '',
        activeTaskTitle: p.activeTaskTitle || u.activeTaskTitle || '',
        lastSeenAt: p.lastSeenAt || u.lastSeenAt || u.lastLogin || null,
        activeDeviceCount: p.activeDeviceCount ?? u.activeDeviceCount ?? 0,
      };
    });
  }, [filteredUsers, presenceMap]);

  const visibleUsers = useMemo(() => {
    return enrichedUsers.filter((u) => {
      const role = u.type || u.accountType || 'user';
      if (roleFilter === 'admin' && role !== 'admin') return false;
      if (roleFilter === 'user' && role === 'admin') return false;
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'inactive' && u.isActive) return false;
      if (statusFilter === 'verified' && !u.isEmailVerified) return false;
      if (statusFilter === 'unverified' && u.isEmailVerified) return false;
      if (presenceFilter !== 'all' && (u.presenceStatus || 'offline') !== presenceFilter) {
        return false;
      }
      return true;
    });
  }, [enrichedUsers, roleFilter, statusFilter, presenceFilter]);

  const currentPage = pagination?.page ?? 1;
  const pageLimit = pagination?.limit ?? 50;
  const totalRecords = pagination?.total ?? filteredUsers.length;
  const totalPages = Math.max(1, pagination?.totalPages ?? pagination?.pages ?? 1);
  const hasPrevPage = pagination?.hasPrevPage ?? currentPage > 1;
  const hasNextPage = pagination?.hasNextPage ?? currentPage < totalPages;
  const rowOffset = (currentPage - 1) * pageLimit;

  return (
    <div className="space-y-5 w-full">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">Users</h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Manage workspace accounts, roles, verification status, and live presence.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="h-8 gap-1.5 text-xs"
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={visibleUsers.length === 0}
            onClick={() => exportUsersCsv(visibleUsers)}
            className="h-8 gap-1.5 text-xs"
          >
            <Download className="size-3.5" />
            Export CSV
          </Button>
          {onAddUser && (
            <Button type="button" size="sm" onClick={onAddUser} className="h-8 gap-1.5 text-xs">
              <UserPlus className="size-3.5" />
              New User
            </Button>
          )}
        </div>
      </div>

      {/* Table Card */}
      <div className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-col gap-3 border-b border-border/60 bg-secondary/15 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
              <Input
                type="text"
                placeholder={PLACEHOLDERS.admin.searchUsers}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 pl-9 text-xs bg-background border-border/70 rounded-xl"
              />
            </div>

            <span className="shrink-0 text-xs text-muted-foreground tabular-nums ml-auto">
              {pagination ? (
                <>
                  <span className="text-foreground font-semibold">{visibleUsers.length}</span> of{' '}
                  <span className="text-foreground font-semibold">{totalRecords}</span> records
                </>
              ) : (
                <>
                  <span className="text-foreground font-semibold">{visibleUsers.length}</span> records
                </>
              )}
            </span>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <div className="flex items-center gap-1" role="group" aria-label="Filter by role">
              {[
                { id: 'all', label: 'All roles' },
                { id: 'admin', label: 'Admins' },
                { id: 'user', label: 'Users' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={roleFilter === opt.id}
                  onClick={() => setRoleFilter(opt.id)}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-medium motion-safe:transition-colors cursor-pointer border',
                    roleFilter === opt.id
                      ? 'bg-primary/12 text-primary border-primary/25'
                      : 'bg-background/60 text-muted-foreground border-border/50 hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <span className="hidden sm:inline-block h-3.5 w-px bg-border/70" aria-hidden="true" />

            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Filter by presence">
              {[
                { id: 'all', label: 'Any presence' },
                { id: 'working', label: 'Working' },
                { id: 'online', label: 'Online' },
                { id: 'idle', label: 'Idle' },
                { id: 'offline', label: 'Offline' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={presenceFilter === opt.id}
                  onClick={() => setPresenceFilter(opt.id)}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-medium motion-safe:transition-colors cursor-pointer border',
                    presenceFilter === opt.id
                      ? 'bg-secondary text-foreground border-border'
                      : 'bg-background/60 text-muted-foreground border-border/50 hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <span className="hidden sm:inline-block h-3.5 w-px bg-border/70" aria-hidden="true" />

            <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Filter by status">
              {[
                { id: 'all', label: 'All status' },
                { id: 'active', label: 'Active' },
                { id: 'inactive', label: 'Inactive' },
                { id: 'verified', label: 'Verified' },
                { id: 'unverified', label: 'Unverified' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={statusFilter === opt.id}
                  onClick={() => setStatusFilter(opt.id)}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-medium motion-safe:transition-colors cursor-pointer border',
                    statusFilter === opt.id
                      ? 'bg-secondary text-foreground border-border'
                      : 'bg-background/60 text-muted-foreground border-border/50 hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-secondary/10">
                {['#', 'User', 'Email', 'Role', 'Presence', 'Account', 'Last Seen', 'Last Login', 'Actions'].map((h, i) => (
                  <th
                    key={i}
                    className={cn(
                      'px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap',
                      i === 8 && 'text-right'
                    )}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {isLoading && visibleUsers.length === 0 ? (
                <tr>
                  <td colSpan="9" className="py-14 text-center">
                    <p className="text-xs text-muted-foreground">loading users...</p>
                  </td>
                </tr>
              ) : error && visibleUsers.length === 0 ? (
                <tr>
                  <td colSpan="9" className="py-14 text-center space-y-2">
                    <AlertCircle className="mx-auto size-7 text-destructive/60" />
                    <p className="text-xs text-destructive font-medium">{error}</p>
                    {onRetry && (
                      <Button variant="outline" size="sm" onClick={onRetry} className="h-8 gap-1.5 text-xs">
                        <RefreshCw className="size-3.5" />
                        retry
                      </Button>
                    )}
                  </td>
                </tr>
              ) : visibleUsers.length > 0 ? (
                visibleUsers.map((u, idx) => {
                  const id = u.id || u._id;
                  const isSelf = Boolean(currentUserId && id === currentUserId);
                  const presence = u.presenceStatus || 'offline';
                  return (
                    <tr key={id} className="group motion-safe:transition-colors hover:bg-secondary/25">
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="text-[11px] text-muted-foreground/70 tabular-nums">
                          {String(rowOffset + idx + 1).padStart(3, '0')}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 text-primary text-xs font-bold border border-primary/20">
                              {(u.fullName || u.username || 'U').charAt(0).toUpperCase()}
                            </div>
                            <PresenceDot
                              status={presence}
                              className="absolute -bottom-0.5 -right-0.5 size-2.5"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-semibold text-foreground leading-tight">
                                {u.fullName || u.username}
                              </p>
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

                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="text-xs text-muted-foreground">{u.email}</span>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        <RoleBadge type={u.type || u.accountType} />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        <PresenceBadge
                          status={presence}
                          detail={u.activeTaskTitle || u.routeLabel}
                        />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        <StatusPill verified={u.isEmailVerified} active={u.isActive} />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {formatRelativeTime(u.lastSeenAt || u.lastLogin)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {u.lastLogin
                          ? new Date(u.lastLogin).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'Never'}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center justify-end gap-0.5">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Inspect ${u.username}`}
                                  className="size-7 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10"
                                  onClick={() => {
                                    setSelectedUser?.(u);
                                    setShowUserDetails?.(true);
                                  }}
                                >
                                  <Eye className="size-3.5" />
                                </Button>
                              }
                            />
                            <TooltipContent className="text-xs">Inspect user</TooltipContent>
                          </Tooltip>

                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`View sessions for ${u.username}`}
                                  className="size-7 rounded-md text-muted-foreground hover:text-info hover:bg-info/10"
                                  onClick={() => onViewUserSessions?.(u)}
                                >
                                  <Timer className="size-3.5" />
                                </Button>
                              }
                            />
                            <TooltipContent className="text-xs">View sessions</TooltipContent>
                          </Tooltip>

                          {onToggleUserActive && !isSelf && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={u.isActive ? `Deactivate ${u.username}` : `Activate ${u.username}`}
                                    className={cn(
                                      'size-7 rounded-md text-muted-foreground',
                                      u.isActive
                                        ? 'hover:text-warning hover:bg-warning/10'
                                        : 'hover:text-success hover:bg-success/10'
                                    )}
                                    onClick={() => onToggleUserActive(u)}
                                  >
                                    {u.isActive ? <UserX className="size-3.5" /> : <UserCheck className="size-3.5" />}
                                  </Button>
                                }
                              />
                              <TooltipContent className="text-xs">
                                {u.isActive ? 'Deactivate user' : 'Activate user'}
                              </TooltipContent>
                            </Tooltip>
                          )}

                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Edit ${u.username}`}
                                  className="size-7 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10"
                                  onClick={() => handleEditUser?.(u)}
                                >
                                  <Edit className="size-3.5" />
                                </Button>
                              }
                            />
                            <TooltipContent className="text-xs">Edit user</TooltipContent>
                          </Tooltip>

                          {!isSelf && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Delete ${u.username}`}
                                    className="size-7 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                                    onClick={() => handleDeleteUser?.(id)}
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                }
                              />
                              <TooltipContent className="text-xs">Delete user</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="9" className="py-14 text-center">
                    <AlertCircle className="mx-auto mb-2 size-7 text-muted-foreground/30" />
                    <p className="text-xs text-muted-foreground">No users match your current filters.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {pagination && onPageChange && (
          <div className="flex items-center justify-between border-t border-border/60 bg-secondary/15 px-5 py-2.5">
            <span className="text-xs text-muted-foreground tabular-nums">
              page <span className="text-foreground font-semibold">{currentPage}</span> of{' '}
              <span className="text-foreground font-semibold">{totalPages}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hasPrevPage || isLoading}
                onClick={() => onPageChange(currentPage - 1)}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                <ChevronLeft className="size-3.5" />
                prev
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hasNextPage || isLoading}
                onClick={() => onPageChange(currentPage + 1)}
                className="h-7 gap-1 px-2.5 text-xs"
              >
                next
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default UsersTab;
