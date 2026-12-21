import {
  Palette,
  RefreshCw,
  Check,
  Database,
  Users,
  Timer,
  Activity,
  ArrowUpRight,
  Server,
  Clock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@contexts/ThemeContext';
import toast from 'react-hot-toast';

export function SettingsTab({ stats, onRefresh, onNavigateTab }) {
  const { theme, setTheme, availableThemes, setShowThemeModal } = useTheme();
  const activeTheme = availableThemes?.find((t) => t.id === theme) || availableThemes?.[0];

  const handleRefresh = async () => {
    try {
      await onRefresh?.();
      toast.success('Admin data refreshed.');
    } catch {
      toast.error('Failed to refresh admin data.');
    }
  };

  return (
    <div className="w-full space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          Admin Settings
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
          Customize your console appearance, inspect live diagnostics, and review presence thresholds.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Theme Customization (all 14 themes) */}
        <section className="xl:col-span-7 rounded-2xl border border-border/70 bg-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Palette className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Theme &amp; Appearance
                </h2>
                <p className="text-xs text-muted-foreground">
                  Choose any of the {availableThemes?.length || 14} Athena themes for your console.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowThemeModal(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <Palette className="size-3.5" />
              Full preview modal
            </Button>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-secondary/25 px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  aria-hidden="true"
                  className="size-9 rounded-lg border border-border/80 shrink-0 relative overflow-hidden"
                  style={{ backgroundColor: activeTheme?.color }}
                >
                  <span
                    className="absolute bottom-0 right-0 size-4.5 rounded-tl-full"
                    style={{ backgroundColor: activeTheme?.accent }}
                  />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">
                    {activeTheme?.name || 'System Default'}
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {activeTheme?.description || 'Synced to your account preference'}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-success/10 border border-success/25 px-2.5 py-0.5 text-[10px] font-semibold text-success shrink-0">
                <Check className="size-3" />
                Active
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(availableThemes || []).map((item) => {
                const isSelected = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setTheme(item.id);
                      toast.success(`Switched theme to ${item.name}`);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? 'border-primary bg-primary/8 text-foreground font-semibold'
                        : 'border-border/60 bg-background/60 hover:bg-secondary/40 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="size-5 rounded-full border border-border/70 shrink-0"
                      style={{
                        background: `linear-gradient(135deg, ${item.color} 50%, ${item.accent} 50%)`,
                      }}
                    />
                    <span className="text-xs truncate flex-1">{item.name}</span>
                    {isSelected && <Check className="size-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Data, Diagnostics & Presence Rules */}
        <div className="xl:col-span-5 space-y-5">
          <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
            <div className="flex items-center gap-2.5 border-b border-border/60 px-5 py-4">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground">
                <Server className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Data &amp; Diagnostics
                </h2>
                <p className="text-xs text-muted-foreground">
                  Snapshot of loaded records and manual refresh controls.
                </p>
              </div>
            </div>

            <div className="divide-y divide-border/50">
              <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">Refresh Admin Data</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Reload users, presence, sign-in logs, and focus sessions.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={handleRefresh} className="h-8 gap-1.5 text-xs">
                  <RefreshCw className="size-3.5" />
                  Refresh now
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-4 px-5 py-4 bg-secondary/15">
                <div>
                  <p className="text-[11px] text-muted-foreground">Total Users</p>
                  <p className="text-lg font-bold text-foreground tabular-nums">{stats?.totalUsers ?? 0}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Live Presence</p>
                  <p className="text-lg font-bold text-success tabular-nums">{stats?.liveUsersCount ?? 0}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Total Sessions</p>
                  <p className="text-lg font-bold text-foreground tabular-nums">{stats?.totalFocusSessions ?? 0}</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Active Focus</p>
                  <p className="text-lg font-bold text-primary tabular-nums">{stats?.activeFocusSessions ?? 0}</p>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
            <div className="flex items-center gap-2.5 border-b border-border/60 px-5 py-4">
              <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground">
                <Clock className="size-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground leading-tight">
                  Presence Thresholds
                </h2>
                <p className="text-xs text-muted-foreground">
                  How live user status is determined from activity heartbeats.
                </p>
              </div>
            </div>

            <div className="divide-y divide-border/45 text-xs">
              {[
                { label: 'Working', dot: 'bg-primary', desc: 'Active focus session running or timer active' },
                { label: 'Online', dot: 'bg-success', desc: 'Heartbeat received within the last 2 minutes' },
                { label: 'Idle', dot: 'bg-warning', desc: 'Tab hidden, no input for 3m, or last seen 2–10m ago' },
                { label: 'Offline', dot: 'bg-muted-foreground/50', desc: 'Signed out or no heartbeat for over 10 minutes' },
              ].map((rule) => (
                <div key={rule.label} className="flex items-center justify-between gap-3 px-5 py-3">
                  <span className="inline-flex items-center gap-2 font-semibold text-foreground shrink-0">
                    <span className={`size-2 rounded-full ${rule.dot}`} />
                    {rule.label}
                  </span>
                  <span className="text-muted-foreground text-right text-[11px]">{rule.desc}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Quick Navigation */}
      {onNavigateTab && (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { id: 'activity', label: 'Activity & Presence', desc: 'Live status & device log', icon: Activity },
            { id: 'users', label: 'Manage Users', desc: 'Roles, verification, exports', icon: Users },
            { id: 'user-sessions', label: 'Audit Sessions', desc: 'Ratings, pauses, notes', icon: Timer },
            { id: 'developer-data', label: 'Developer Data', desc: 'Generate realistic fixtures', icon: Database },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigateTab(item.id)}
              className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card p-4 text-left hover:bg-secondary/35 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground shrink-0">
                  <item.icon className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-foreground truncate">{item.label}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{item.desc}</p>
                </div>
              </div>
              <ArrowUpRight className="size-4 text-muted-foreground shrink-0" />
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

export default SettingsTab;
