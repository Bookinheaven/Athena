import React, { useState, useMemo } from "react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Calendar,
  Target,
  History,
  Settings,
  Shield,
  LogOut,
  Users,
} from "lucide-react";
import { useAuth } from "@contexts/AuthContext";
import { useUIStore } from "@/stores/uiStore";
import { APP_CONFIG } from "@/config/branding";
import { ConfirmModal } from "@/components/ConfirmModal";
import AccountSwitcherModal from "@/components/AccountSwitcherModal";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { useElectronWindowState } from "@/components/Desktop/WindowControls";

const mainNavItems = [
  { to: "/dashboard", icon: LayoutDashboard, label: "Today" },
  { to: "/planner", icon: Calendar, label: "Plan" },
  { to: "/focus-page", icon: Target, label: "Focus" },
  { to: "/sessions", icon: History, label: "History" },
];

const getInitials = (name) => {
  if (!name) return "U";
  return name.split(" ").map((p) => p[0]).join("").toUpperCase().slice(0, 2);
};

export const Sidebar = ({ className }) => {
  const { user, logout } = useAuth();
  const sidebarCollapsed = useUIStore((state) => state.sidebarCollapsed);
  const { isDesktop } = useElectronWindowState();
  const navigate = useNavigate();
  const location = useLocation();

  const secondaryNavItems = useMemo(() => {
    const items = [{ to: "/settings", icon: Settings, label: "Settings" }];
    if (user?.type === "admin" || user?.accountType === "admin") {
      items.push({ to: "/admin/dashboard", icon: Shield, label: "Admin" });
    }
    return items;
  }, [user?.type, user?.accountType]);

  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showSwitcherModal, setShowSwitcherModal] = useState(false);

  const handleLogoutConfirm = async () => {
    try {
      await logout();
      navigate("/login");
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      setShowLogoutModal(false);
    }
  };

  /**
   * Fixed-anchor geometry so icons NEVER shift horizontally during collapse/expand:
   * outer px-2.5 (10px) + w-10 (40px icon slot) + px-2.5 (10px) === w-[60px] collapsed.
   * Text labels remain mounted and smoothly fade out as the rail clips closed.
   */
  const renderNavItem = ({ to, icon: Icon, label, isSecondary }) => {
    const isActive =
      to === "/dashboard"
        ? location.pathname === "/dashboard" && (!isSecondary || location.hash === "#insights")
        : location.pathname.startsWith(to);

    const content = (
      <NavLink
        to={to}
        aria-label={label}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "group relative flex items-center h-9 w-full rounded-lg motion-safe:transition-colors motion-safe:duration-150 cursor-pointer select-none overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
            : "text-sidebar-foreground/65 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground font-medium"
        )}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
          />
        )}
        <span className="w-10 h-9 flex items-center justify-center shrink-0">
          <Icon
            className={cn(
              "h-[17px] w-[17px] shrink-0 motion-safe:transition-colors motion-safe:duration-150",
              isActive
                ? "text-primary"
                : "text-sidebar-foreground/55 group-hover:text-sidebar-foreground"
            )}
          />
        </span>
        <span
          aria-hidden={sidebarCollapsed}
          className={cn(
            "text-[13px] tracking-[-0.01em] truncate whitespace-nowrap pr-2.5 motion-safe:transition-opacity motion-safe:duration-150",
            sidebarCollapsed ? "opacity-0 pointer-events-none" : "opacity-100"
          )}
        >
          {label}
        </span>
      </NavLink>
    );

    if (sidebarCollapsed) {
      return (
        <Tooltip key={label + to}>
          <TooltipTrigger render={content} />
          <TooltipContent side="right" className="font-medium text-xs">
            {label}
          </TooltipContent>
        </Tooltip>
      );
    }

    return <React.Fragment key={label + to}>{content}</React.Fragment>;
  };

  return (
    <>
      <aside
        className={cn(
          "relative h-full z-30 flex flex-col shrink-0 border-r border-sidebar-border/80 bg-sidebar motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out will-change-[width] select-none overflow-hidden",
          sidebarCollapsed ? "w-[60px]" : "w-[232px]",
          className
        )}
      >
        {/* Brand Header (matches Topbar h-10 hairline; draggable in Electron) */}
        <div
          className="h-10 flex items-center px-2.5 border-b border-sidebar-border/70 shrink-0 overflow-hidden"
          style={isDesktop ? { WebkitAppRegion: "drag" } : undefined}
        >
          <span className="w-10 h-10 flex items-center justify-center shrink-0">
            <button
              type="button"
              onClick={() => navigate("/dashboard")}
              aria-label={`${APP_CONFIG.name} home`}
              style={isDesktop ? { WebkitAppRegion: "no-drag" } : undefined}
              className="w-6 h-6 rounded-md bg-sidebar-primary text-sidebar-primary-foreground font-bold flex items-center justify-center text-[11px] tracking-tight shrink-0 shadow-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              {APP_CONFIG.logoLetter}
            </button>
          </span>
          <div
            aria-hidden={sidebarCollapsed}
            className={cn(
              "flex items-baseline gap-1.5 min-w-0 pr-2 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150",
              sidebarCollapsed ? "opacity-0 pointer-events-none" : "opacity-100"
            )}
          >
            <span className="font-semibold text-[13px] tracking-[-0.01em] text-sidebar-foreground leading-none truncate">
              {APP_CONFIG.name}
            </span>
            <button
              type="button"
              tabIndex={sidebarCollapsed ? -1 : 0}
              onClick={() => navigate("/about")}
              title="About"
              aria-label={`Version ${APP_CONFIG.version} — About`}
              style={isDesktop ? { WebkitAppRegion: "no-drag" } : undefined}
              className="text-[10px] text-sidebar-foreground/45 hover:text-sidebar-foreground/85 leading-none font-normal tabular-nums motion-safe:transition-colors cursor-pointer rounded px-0.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring"
            >
              {APP_CONFIG.version}
            </button>
          </div>
        </div>

        {/* Navigation Groups (constant px-2.5 keeps every icon anchored at x = 30px) */}
        <nav
          aria-label="Main Navigation"
          className={cn(
            "flex-1 px-2.5 pt-2.5 pb-3 overflow-y-auto overflow-x-hidden custom-scrollbar motion-safe:transition-[gap] motion-safe:duration-200 flex flex-col",
            sidebarCollapsed ? "gap-1.5" : "gap-3"
          )}
        >
          <div className="space-y-0.5">
            <div
              className={cn(
                "flex items-center overflow-hidden motion-safe:transition-all motion-safe:duration-200",
                sidebarCollapsed ? "h-0 opacity-0 mb-0" : "h-5 opacity-100 mb-0.5"
              )}
            >
              <span
                aria-hidden={sidebarCollapsed}
                className="px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/40 whitespace-nowrap"
              >
                Workspace
              </span>
            </div>
            {mainNavItems.map(renderNavItem)}
          </div>

          <div className="space-y-0.5">
            <div
              className={cn(
                "relative flex items-center overflow-hidden motion-safe:transition-all motion-safe:duration-200",
                sidebarCollapsed ? "h-2.5 my-0.5" : "h-5 mb-0.5"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute left-2 right-2 h-px bg-sidebar-border/70 motion-safe:transition-opacity motion-safe:duration-150",
                  sidebarCollapsed ? "opacity-100" : "opacity-0"
                )}
              />
              <span
                aria-hidden={sidebarCollapsed}
                className={cn(
                  "px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/40 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150",
                  sidebarCollapsed ? "opacity-0" : "opacity-100"
                )}
              >
                System
              </span>
            </div>
            {secondaryNavItems.map(renderNavItem)}
          </div>
        </nav>

        {/* Unified User Footer (avatar stays anchored at x = 30px in both states) */}
        <div className="border-t border-sidebar-border/70 shrink-0 overflow-hidden px-2.5 py-2">
          <div
            className={cn(
              "flex items-center rounded-xl border motion-safe:transition-colors motion-safe:duration-200 overflow-hidden",
              sidebarCollapsed
                ? "bg-transparent border-transparent"
                : "bg-sidebar-accent/30 border-sidebar-border/50"
            )}
          >
            <button
              type="button"
              onClick={() => navigate("/profile")}
              aria-label="Go to profile"
              className="flex items-center min-w-0 flex-1 h-10 rounded-lg hover:bg-sidebar-accent/60 motion-safe:transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring overflow-hidden"
            >
              <span className="w-10 h-10 flex items-center justify-center shrink-0">
                <Avatar className="h-7 w-7 border border-sidebar-border/70 bg-sidebar-accent shrink-0">
                  <AvatarImage src={user?.avatar} alt={user?.fullName || "User"} />
                  <AvatarFallback className="bg-sidebar-accent text-sidebar-accent-foreground font-semibold text-[10px]">
                    {getInitials(user?.fullName || user?.username)}
                  </AvatarFallback>
                </Avatar>
              </span>
              <div
                aria-hidden={sidebarCollapsed}
                className={cn(
                  "min-w-0 flex-1 pr-1 whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150",
                  sidebarCollapsed ? "opacity-0 pointer-events-none" : "opacity-100"
                )}
              >
                <p className="text-xs font-semibold text-sidebar-foreground leading-tight truncate">
                  {user?.fullName || user?.username || "Account"}
                </p>
                <p className="text-[10px] text-sidebar-foreground/50 leading-tight mt-0.5 truncate">
                  {user?.email || "workspace"}
                </p>
              </div>
            </button>

            <div
              aria-hidden={sidebarCollapsed}
              className={cn(
                "flex items-center shrink-0 gap-0.5 pr-1 motion-safe:transition-opacity motion-safe:duration-150",
                sidebarCollapsed ? "opacity-0 pointer-events-none w-0 overflow-hidden pr-0" : "opacity-100"
              )}
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => setShowSwitcherModal(true)}
                      tabIndex={sidebarCollapsed ? -1 : 0}
                      aria-label="Switch account"
                      className="h-7 w-7 flex items-center justify-center rounded-lg text-sidebar-foreground/50 hover:text-sidebar-foreground hover:bg-sidebar-accent motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                    >
                      <Users className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <TooltipContent side="top" className="text-xs font-medium">
                  Switch account
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => setShowLogoutModal(true)}
                      tabIndex={sidebarCollapsed ? -1 : 0}
                      aria-label="Log out"
                      className="h-7 w-7 flex items-center justify-center rounded-lg text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <TooltipContent side="top" className="text-xs font-medium">
                  Log out
                </TooltipContent>
              </Tooltip>
            </div>
          </div>

          {/* Collapsed logout icon smoothly reveals beneath the anchored avatar */}
          <div
            aria-hidden={!sidebarCollapsed}
            className={cn(
              "overflow-hidden motion-safe:transition-all motion-safe:duration-200",
              sidebarCollapsed ? "h-9 opacity-100 mt-1" : "h-0 opacity-0 mt-0 pointer-events-none"
            )}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => setShowLogoutModal(true)}
                    tabIndex={sidebarCollapsed ? 0 : -1}
                    aria-label="Log out"
                    className="w-10 h-9 flex items-center justify-center rounded-lg text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                }
              />
              <TooltipContent side="right" className="font-medium text-xs">
                Log out
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </aside>

      <ConfirmModal
        isOpen={showLogoutModal}
        title={`Logout ${APP_CONFIG.shortName}`}
        message="Are you sure you want to log out? Any unsaved focus session progress might be lost."
        onConfirm={handleLogoutConfirm}
        onCancel={() => setShowLogoutModal(false)}
        type="danger"
      />

      <AccountSwitcherModal
        isOpen={showSwitcherModal}
        onClose={() => setShowSwitcherModal(false)}
      />
    </>
  );
};

export default Sidebar;
