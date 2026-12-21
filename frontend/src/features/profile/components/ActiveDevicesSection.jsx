import React, { useEffect, useState, useCallback } from "react";
import { Monitor, Globe, RefreshCw, LogOut, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import authService from "@services/authService";
import toast from "react-hot-toast";

function formatLastActive(ts) {
  if (!ts) return "Unknown";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "Unknown";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Active now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export const ActiveDevicesSection = () => {
  const [devices, setDevices] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [revokingId, setRevokingId] = useState(null);

  const loadDevices = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const res = await authService.listDevices();
      if (res?.success && Array.isArray(res.devices)) {
        setDevices(res.devices);
      } else {
        setDevices([]);
      }
    } catch (err) {
      setError(err?.message || "Could not load signed-in devices.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const handleRevoke = async (device) => {
    if (!device?.id || device.isCurrent) return;
    setRevokingId(device.id);
    try {
      const res = await authService.revokeDevice(device.id);
      if (res?.success) {
        setDevices((prev) => prev.filter((d) => d.id !== device.id));
        toast.success("Device signed out.");
      } else {
        toast.error(res?.message || "Failed to revoke device.");
      }
    } catch (err) {
      toast.error(err?.message || "Failed to revoke device.");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-6 py-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground tracking-tight">
            Active Devices
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Where your account is currently signed in.
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Refresh active devices"
          onClick={loadDevices}
          disabled={isLoading}
          className="size-7 rounded-md text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className={`size-3.5 ${isLoading ? "motion-safe:animate-spin" : ""}`} />
        </Button>
      </div>

      {error ? (
        <div className="px-6 py-5 text-xs text-muted-foreground flex items-center justify-between gap-2">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={loadDevices} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      ) : isLoading && devices.length === 0 ? (
        <div className="px-6 py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 motion-safe:animate-spin" />
          Loading devices...
        </div>
      ) : devices.length === 0 ? (
        <div className="px-6 py-6 text-center text-xs text-muted-foreground">
          No active device records found.
        </div>
      ) : (
        <div className="divide-y divide-border/45">
          {devices.map((d) => {
            const isDesktop = d.clientType === "electron";
            return (
              <div key={d.id} className="flex items-center justify-between gap-3 px-6 py-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-secondary/70 border border-border/60 shrink-0">
                    {isDesktop ? (
                      <Monitor className="size-4 text-info" />
                    ) : (
                      <Globe className="size-4 text-muted-foreground" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-semibold text-foreground truncate">
                        {d.deviceLabel || (isDesktop ? "Desktop Client" : "Web Browser")}
                      </p>
                      {d.isCurrent && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success/10 border border-success/25 px-1.5 py-0.5 text-[10px] font-semibold text-success shrink-0">
                          <span className="size-1.5 rounded-full bg-success" />
                          This device
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {formatLastActive(d.lastActiveAt)}
                      {d.rememberMe ? " · Keep signed in" : ""}
                    </p>
                  </div>
                </div>

                {!d.isCurrent && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={revokingId === d.id}
                    onClick={() => handleRevoke(d)}
                    className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                  >
                    <LogOut className="size-3" />
                    {revokingId === d.id ? "Revoking..." : "Revoke"}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default ActiveDevicesSection;
