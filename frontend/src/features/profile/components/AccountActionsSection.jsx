import React from "react";
import { LogOut, MonitorSmartphone, Palette, Bell, Timer, ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useSignOut } from "@/hooks/useSignOut";
import toast from "react-hot-toast";

export const AccountActionsSection = () => {
  const signOut = useSignOut({
    onSuccess: (mode) => {
      if (mode === "all") {
        toast.success("Signed out of all devices.");
      }
    },
  });

  return (
    <>
      <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        <div className="border-b border-border/60 px-6 py-4">
          <h2 className="text-sm font-semibold text-foreground tracking-tight">
            Preferences
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Quick links to customize your workspace.
          </p>
        </div>

        <div className="divide-y divide-border/45">
          {[
            { to: "/settings/appearance", icon: Palette, label: "Appearance & Theme", desc: "Switch between 14 themes" },
            { to: "/settings/focus", icon: Timer, label: "Focus Defaults", desc: "Session & break durations" },
            { to: "/settings/notifications", icon: Bell, label: "Audio & Alerts", desc: "Completion sounds & notices" },
          ].map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="flex items-center justify-between gap-3 px-6 py-3 hover:bg-secondary/35 motion-safe:transition-colors"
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
            </Link>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
        <div className="border-b border-border/60 px-6 py-4">
          <h2 className="text-sm font-semibold text-foreground tracking-tight">
            Session Controls
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Sign out of this device or revoke every active session.
          </p>
        </div>

        <div className="divide-y divide-border/45 px-6">
          <div className="flex items-center justify-between gap-4 py-4">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-foreground">Sign out here</p>
              <p className="text-[11px] text-muted-foreground">
                Ends your session on this browser or desktop app.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={signOut.isLoading}
              onClick={() => signOut.openSignOut("single")}
              className="h-8 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive border-border shrink-0 cursor-pointer"
            >
              <LogOut className="size-3.5 mr-1.5" />
              Sign out
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 py-4">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-foreground">Sign out everywhere</p>
              <p className="text-[11px] text-muted-foreground">
                Revokes all active web and desktop sessions across devices.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={signOut.isLoading}
              onClick={() => signOut.openSignOut("all")}
              className="h-8 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive border-border shrink-0 cursor-pointer"
            >
              <MonitorSmartphone className="size-3.5 mr-1.5" />
              Sign out of all devices
            </Button>
          </div>
        </div>
      </section>

      <ConfirmModal {...signOut.modalProps} />
    </>
  );
};

export default AccountActionsSection;
