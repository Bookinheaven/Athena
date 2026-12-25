import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Menu,
  User,
  Settings as SettingsIcon,
  Users,
  Palette,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shield,
  Sparkles,
  Info,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { useAuth } from "@contexts/AuthContext";
import { useTheme } from "@contexts/ThemeContext";
import { useUIStore } from "@/stores/uiStore";
import { APP_CONFIG } from "@/config/branding";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ConfirmModal } from "@/components/ConfirmModal";
import AccountSwitcherModal from "@/components/AccountSwitcherModal";
import { WindowControls, useElectronWindowState } from "@/components/Desktop/WindowControls";

const ROUTE_TITLES = {
  "/dashboard": "Today",
  "/planner": "Planner",
  "/focus-page": "Focus",
  "/sessions": "History",
  "/profile": "Profile",
  "/settings": "Settings",
  "/about": "About",
  "/admin/dashboard": "Admin",
};

const SETTINGS_LABELS = {
  appearance: "Appearance",
  focus: "Focus",
  notifications: "Audio & Alerts",
  ai: "Ask Athena",
  about: "About",
};

const getInitials = (name) => {
  if (!name) return "U";
  return name.split(" ").map((p) => p[0]).join("").toUpperCase().slice(0, 2);
};

function resolveBreadcrumb(pathname) {
  if (ROUTE_TITLES[pathname]) {
    return { section: ROUTE_TITLES[pathname], sub: null };
  }
  if (pathname.startsWith("/settings/")) {
    const slug = pathname.split("/")[2];
    return { section: "Settings", sub: SETTINGS_LABELS[slug] || null };
  }
  if (pathname.startsWith("/settings")) {
    return { section: "Settings", sub: null };
  }
  return { section: APP_CONFIG.shortName, sub: null };
}

export const Topbar = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { setShowThemeModal } = useTheme();
  const sidebarCollapsed = useUIStore((state) => state.sidebarCollapsed);
  const toggleSidebarCollapsed = useUIStore((state) => state.toggleSidebarCollapsed);
  const toggleMobileNav = useUIStore((state) => state.toggleMobileNav);
  const toggleAskAthena = useUIStore((state) => state.toggleAskAthena);
  const askAthenaOpen = useUIStore((state) => state.askAthenaOpen);
  const userId = user?.id;

  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showSwitcherModal, setShowSwitcherModal] = useState(false);
  const { isDesktop } = useElectronWindowState();

  const { section, sub } = resolveBreadcrumb(location.pathname);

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

  const openCommandPalette = () =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));

  return (
    <header
      className="h-10 border-b border-border/70 bg-background/90 backdrop-blur-md text-foreground flex items-center justify-between gap-2 pl-2.5 sm:pl-4 pr-0 shrink-0 z-20 select-none motion-safe:transition-colors"
      style={isDesktop ? { WebkitAppRegion: "drag" } : undefined}
    >
      {/* Left: sidebar toggle + clean route breadcrumb */}
      <div
        className="flex items-center gap-1 min-w-0"
        style={isDesktop ? { WebkitAppRegion: "no-drag" } : undefined}
      >
        {/* Mobile menu button */}
        <button
          type="button"
          onClick={toggleMobileNav}
          className="lg:hidden h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4 w-4" />
        </button>

        {/* Desktop sidebar collapse toggle */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => toggleSidebarCollapsed(userId)}
                className="hidden lg:inline-flex items-center justify-center h-7 w-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                )}
              </button>
            }
          />
          <TooltipContent side="bottom" className="text-xs font-medium">
            {sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          </TooltipContent>
        </Tooltip>

        <span aria-hidden="true" className="hidden lg:block h-3.5 w-px bg-border/80 mx-1" />

        <nav aria-label="Breadcrumb" className="flex items-center gap-1 min-w-0 text-xs">
          <span
            key={section}
            className={
              sub
                ? "text-muted-foreground font-medium truncate"
                : "text-foreground font-semibold tracking-[-0.01em] truncate motion-safe:animate-in motion-safe:fade-in-50 motion-safe:duration-150"
            }
          >
            {section}
          </span>
          {sub && (
            <>
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0" />
              <span
                key={sub}
                className="text-foreground font-semibold tracking-[-0.01em] truncate motion-safe:animate-in motion-safe:fade-in-50 motion-safe:duration-150"
              >
                {sub}
              </span>
            </>
          )}
        </nav>
      </div>

      {/* Right: compact command trigger, theme picker, account menu, Electron window controls */}
      <div
        className="flex items-center h-full shrink-0"
        style={isDesktop ? { WebkitAppRegion: "no-drag" } : undefined}
      >
        <div className={isDesktop ? "flex items-center gap-1 pr-1.5" : "flex items-center gap-1 pr-2.5 sm:pr-4"}>
        {/* Inline Command Palette Search Trigger */}
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label="Search or jump to (⌘K)"
          className="hidden sm:flex items-center gap-1.5 h-6.5 w-44 md:w-52 px-2 rounded-md border border-border/70 bg-secondary/40 hover:bg-secondary/75 hover:border-border text-muted-foreground hover:text-foreground motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="h-3 w-3 shrink-0 opacity-75" />
          <span className="text-[11px] truncate flex-1 text-left">Search...</span>
          <kbd className="inline-flex items-center rounded border border-border/80 bg-background/80 px-1 py-px font-mono text-[9px] font-medium text-muted-foreground leading-none">
            ⌘K
          </kbd>
        </button>

        {/* Mobile search icon trigger */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="Search or command palette"
                className="sm:hidden h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            }
          />
          <TooltipContent side="bottom" className="text-xs font-medium">
            Search (⌘K)
          </TooltipContent>
        </Tooltip>

        {/* Ask Athena contextual assistant trigger */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={toggleAskAthena}
                aria-label="Ask Athena"
                aria-expanded={askAthenaOpen}
                className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
            }
          />
          <TooltipContent side="bottom" className="text-xs font-medium">
            Ask Athena
          </TooltipContent>
        </Tooltip>

        {/* Theme picker */}
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => setShowThemeModal(true)}
                aria-label="Appearance & theme"
                className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
            }
          />
          <TooltipContent side="bottom" className="text-xs font-medium">
            Theme
          </TooltipContent>
        </Tooltip>

        <span aria-hidden="true" className="h-3.5 w-px bg-border/80 mx-0.5" />

        {/* Account dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-1.5 h-7 pl-1 pr-1.5 rounded-md hover:bg-secondary/70 motion-safe:transition-colors outline-none cursor-pointer group focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="User account menu"
          >
            <Avatar className="h-5 w-5 border border-border/70 bg-secondary shrink-0">
              <AvatarImage src={user?.avatar} alt={user?.fullName || "User"} />
              <AvatarFallback className="bg-secondary text-secondary-foreground font-semibold text-[8px]">
                {getInitials(user?.fullName || user?.username)}
              </AvatarFallback>
            </Avatar>
            <span className="hidden md:block text-[11px] font-medium text-foreground/85 group-hover:text-foreground motion-safe:transition-colors max-w-[96px] truncate leading-none">
              {user?.fullName?.split(" ")[0] || user?.username || "Account"}
            </span>
            <ChevronDown className="hidden md:block h-3 w-3 text-muted-foreground/70 group-hover:text-foreground motion-safe:transition-colors shrink-0" />
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="font-normal pb-2">
              <div className="flex items-center gap-2.5">
                <Avatar className="h-8 w-8 border border-border/60 bg-secondary shrink-0">
                  <AvatarImage src={user?.avatar} alt={user?.fullName || "User"} />
                  <AvatarFallback className="bg-secondary text-secondary-foreground font-semibold text-[11px]">
                    {getInitials(user?.fullName || user?.username)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-semibold text-foreground truncate leading-tight">
                      {user?.fullName || user?.username || "Account"}
                    </p>
                    {(user?.type === "admin" || user?.accountType === "admin") && (
                      <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-primary/15 text-primary rounded">
                        Admin
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate leading-tight mt-0.5">
                    {user?.email || "user@workspace"}
                  </p>
                </div>
              </div>
            </DropdownMenuLabel>

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => navigate("/profile")}>
              <User className="mr-2 h-3.5 w-3.5" />
              <span>Profile</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={() => navigate("/settings")}>
              <SettingsIcon className="mr-2 h-3.5 w-3.5" />
              <span>Settings</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={() => navigate("/about")}>
              <Info className="mr-2 h-3.5 w-3.5" />
              <span>About</span>
            </DropdownMenuItem>

            {(user?.type === "admin" || user?.accountType === "admin") && (
              <DropdownMenuItem onClick={() => navigate("/admin/dashboard")}>
                <Shield className="mr-2 h-3.5 w-3.5 text-primary" />
                <span className="font-medium text-foreground">Admin Dashboard</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => setShowSwitcherModal(true)}>
              <Users className="mr-2 h-3.5 w-3.5" />
              <span>Switch Account</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => setShowLogoutModal(true)} variant="destructive">
              <LogOut className="mr-2 h-3.5 w-3.5" />
              <span>Log out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        </div>

        <WindowControls className="border-l border-border/60" />
      </div>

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
    </header>
  );
};

export default Topbar;
