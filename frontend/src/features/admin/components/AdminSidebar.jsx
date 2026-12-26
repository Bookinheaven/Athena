import {
  LayoutDashboard,
  Users,
  Activity,
  Timer,
  Settings,
  Shield,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ArrowLeft,
  Database,
  History,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useAuth } from '../../../../contexts/AuthContext';
import { APP_CONFIG } from '@/config/branding';
import { useElectronWindowState } from '@/components/Desktop/WindowControls';
import { ConfirmModal } from '@/components/ConfirmModal';
import { useSignOut } from '@/hooks/useSignOut';

const NAV_ITEMS = [
  { id: 'dashboard', icon: LayoutDashboard, label: 'Overview' },
  { id: 'activity', icon: Activity, label: 'Activity' },
  { id: 'users', icon: Users, label: 'Users' },
  { id: 'user-sessions', icon: Timer, label: 'Sessions' },
  { id: 'developer-data', icon: Database, label: 'Dev Data' },
  { id: 'releases', icon: History, label: 'Releases' },
  { id: 'settings', icon: Settings, label: 'Settings' },
];

export function AdminSidebar({
  sidebarOpen,
  setSidebarOpen,
  activeTab,
  setActiveTab,
  stats,
  usersCount,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isDesktop } = useElectronWindowState();
  const signOut = useSignOut();

  const handleLogout = () => {
    signOut.openSignOut('single');
  };

  const renderNavBtn = (item) => {
    const isActive = activeTab === item.id;
    const badgeCount =
      item.id === 'users'
        ? usersCount
        : item.id === 'activity'
          ? stats?.liveUsersCount
          : item.id === 'user-sessions'
            ? stats?.activeFocusSessions
            : null;

    const btn = (
      <button
        type="button"
        onClick={() => setActiveTab(item.id)}
        aria-label={item.label}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          'group relative flex h-9 w-full items-center rounded-lg overflow-hidden motion-safe:transition-colors motion-safe:duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
          isActive
            ? 'bg-sidebar-accent text-sidebar-accent-foreground font-semibold'
            : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground font-medium'
        )}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
          />
        )}
        <span className="w-10 h-9 flex items-center justify-center shrink-0">
          <item.icon
            className={cn(
              'size-[17px] shrink-0 motion-safe:transition-colors',
              isActive
                ? 'text-primary'
                : 'text-sidebar-foreground/55 group-hover:text-sidebar-foreground'
            )}
          />
        </span>
        <span
          aria-hidden={!sidebarOpen}
          className={cn(
            'flex-1 flex items-center justify-between gap-2 min-w-0 pr-2.5 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150',
            sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          )}
        >
          <span className="text-[13px] tracking-[-0.01em] truncate">{item.label}</span>
          {badgeCount > 0 && (
            <span className="text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full bg-primary/15 text-primary leading-none shrink-0">
              {badgeCount}
            </span>
          )}
        </span>
      </button>
    );

    if (!sidebarOpen) {
      return (
        <Tooltip key={item.id}>
          <TooltipTrigger render={btn} />
          <TooltipContent side="right" className="text-xs font-medium">
            {item.label}
          </TooltipContent>
        </Tooltip>
      );
    }

    return <div key={item.id}>{btn}</div>;
  };

  const backBtn = (
    <button
      type="button"
      onClick={() => navigate('/dashboard')}
      aria-label="Back to App"
      className="group flex h-9 w-full items-center rounded-lg overflow-hidden text-sidebar-foreground/65 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground font-medium motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    >
      <span className="w-10 h-9 flex items-center justify-center shrink-0">
        <ArrowLeft className="size-[17px] shrink-0 text-sidebar-foreground/55 group-hover:text-sidebar-foreground" />
      </span>
      <span
        aria-hidden={!sidebarOpen}
        className={cn(
          'text-[13px] tracking-[-0.01em] whitespace-nowrap pr-2.5 motion-safe:transition-opacity motion-safe:duration-150',
          sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
      >
        Back to App
      </span>
    </button>
  );

  return (
    <aside
      className={cn(
        'flex flex-col border-r border-sidebar-border/80 bg-sidebar text-sidebar-foreground motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out overflow-hidden shrink-0 select-none',
        sidebarOpen ? 'w-[228px]' : 'w-[60px]'
      )}
    >
      {/* Header matching h-10 top bar */}
      <div
        className="flex h-10 shrink-0 items-center px-2.5 border-b border-sidebar-border/70 overflow-hidden"
        style={isDesktop ? { WebkitAppRegion: 'drag' } : undefined}
      >
        <span className="w-10 h-10 flex items-center justify-center shrink-0">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Shield className="size-3.5" />
          </span>
        </span>
        <div
          aria-hidden={!sidebarOpen}
          className={cn(
            'flex items-baseline gap-1.5 min-w-0 flex-1 pr-1 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150',
            sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          )}
        >
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-sidebar-foreground truncate">
            Admin
          </span>
          <span className="text-[10px] text-sidebar-foreground/45 truncate">
            {APP_CONFIG.shortName}
          </span>
        </div>
        {sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse admin sidebar"
            style={isDesktop ? { WebkitAppRegion: 'no-drag' } : undefined}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-sidebar-foreground/55 hover:text-sidebar-foreground hover:bg-sidebar-accent/60 motion-safe:transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <PanelLeftClose className="size-3.5" />
          </button>
        )}
      </div>

      {/* Expand toggle when collapsed (anchored cleanly at x=30px) */}
      <div
        className={cn(
          'px-2.5 overflow-hidden motion-safe:transition-all motion-safe:duration-200',
          sidebarOpen ? 'h-0 opacity-0 pt-0' : 'h-10 opacity-100 pt-1.5'
        )}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Expand admin sidebar"
                tabIndex={sidebarOpen ? -1 : 0}
                className="w-10 h-8 inline-flex items-center justify-center rounded-lg text-sidebar-foreground/55 hover:text-sidebar-foreground hover:bg-sidebar-accent/60 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <PanelLeftOpen className="size-4" />
              </button>
            }
          />
          <TooltipContent side="right" className="text-xs font-medium">
            Expand sidebar
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Nav */}
      <nav
        aria-label="Admin Navigation"
        className={cn(
          'flex-1 px-2.5 pt-2.5 pb-3 overflow-y-auto overflow-x-hidden custom-scrollbar flex flex-col',
          sidebarOpen ? 'gap-3' : 'gap-1.5'
        )}
      >
        <div className="space-y-0.5">
          <div
            className={cn(
              'flex items-center overflow-hidden motion-safe:transition-all motion-safe:duration-200',
              sidebarOpen ? 'h-5 opacity-100 mb-0.5' : 'h-0 opacity-0 mb-0'
            )}
          >
            <span className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/40 whitespace-nowrap">
              Management
            </span>
          </div>
          {NAV_ITEMS.map(renderNavBtn)}
        </div>

        <div className="space-y-0.5">
          <div className="h-px mx-2 my-1 bg-sidebar-border/70" />
          {!sidebarOpen ? (
            <Tooltip>
              <TooltipTrigger render={backBtn} />
              <TooltipContent side="right" className="text-xs font-medium">
                Back to App
              </TooltipContent>
            </Tooltip>
          ) : (
            backBtn
          )}
        </div>
      </nav>

      {/* Footer */}
      <div className="border-t border-sidebar-border/70 px-2.5 py-2 shrink-0 overflow-hidden">
        <div
          className={cn(
            'flex items-center rounded-xl border motion-safe:transition-colors overflow-hidden',
            sidebarOpen
              ? 'bg-sidebar-accent/30 border-sidebar-border/50'
              : 'bg-transparent border-transparent'
          )}
        >
          <span className="w-10 h-10 flex items-center justify-center shrink-0">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/15 text-primary text-xs font-bold">
              {user?.fullName?.charAt(0)?.toUpperCase() || 'A'}
            </span>
          </span>
          <div
            aria-hidden={!sidebarOpen}
            className={cn(
              'min-w-0 flex-1 pr-1 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150',
              sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
            )}
          >
            <p className="truncate text-xs font-semibold leading-tight text-sidebar-foreground">
              {user?.fullName || 'Admin'}
            </p>
            <p className="truncate text-[10px] text-sidebar-foreground/50 leading-tight mt-0.5">
              {user?.email || 'administrator'}
            </p>
          </div>
          <div
            aria-hidden={!sidebarOpen}
            className={cn(
              'shrink-0 pr-1 motion-safe:transition-opacity motion-safe:duration-150',
              sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none w-0 overflow-hidden pr-0'
            )}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={handleLogout}
                    aria-label="Sign out"
                    tabIndex={sidebarOpen ? 0 : -1}
                    className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40"
                  >
                    <LogOut className="size-3.5" />
                  </button>
                }
              />
              <TooltipContent side="top" className="text-xs font-medium">
                Sign out
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
      <ConfirmModal {...signOut.modalProps} />
    </aside>
  );
}

export default AdminSidebar;
