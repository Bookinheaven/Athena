import React, { useState } from "react";
import { ShieldCheck, Pencil, Copy, Check, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import ProfileEditDialog from "./ProfileEditDialog";

export const ProfileHeader = ({ user, onUserUpdated }) => {
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  if (!user) return null;

  const getInitials = (name) => {
    if (!name) return "U";
    return name
      .split(" ")
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const initials = getInitials(user.fullName || user.username);
  const userIdDisplay = user.id || "";
  const shortId = userIdDisplay ? userIdDisplay.slice(-8).toUpperCase() : "";
  const roleLabel = user.accountType || user.type || "user";
  const isVerified =
    typeof user.isEmailVerified === "boolean" ? user.isEmailVerified : null;
  const isActive = typeof user.isActive === "boolean" ? user.isActive : true;

  const handleCopyId = async () => {
    if (!userIdDisplay || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(userIdDisplay);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts
    }
  };

  return (
    <>
      <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 sm:gap-5 min-w-0">
            {user.avatar ? (
              <img
                src={user.avatar}
                alt={user.fullName}
                className="size-16 sm:size-20 rounded-2xl border border-border object-cover shadow-xs shrink-0"
              />
            ) : (
              <div
                className="size-16 sm:size-20 rounded-2xl border border-primary/25 bg-primary/12 text-primary flex items-center justify-center font-bold text-xl sm:text-2xl tracking-tight shrink-0 select-none"
                aria-label={`Avatar initials for ${user.fullName}`}
              >
                {initials}
              </div>
            )}

            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight truncate">
                  {user.fullName || user.username}
                </h2>
                <span className="inline-flex items-center rounded-full border border-border/70 bg-secondary/70 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-secondary-foreground">
                  {roleLabel}
                </span>
              </div>

              <p className="text-xs sm:text-sm text-muted-foreground truncate">
                @{user.username}
                {user.email ? ` · ${user.email}` : ""}
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {isVerified !== null && (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                      isVerified
                        ? "bg-success/10 text-success border-success/25"
                        : "bg-warning/10 text-warning border-warning/25"
                    }`}
                  >
                    {isVerified ? (
                      <CheckCircle2 className="size-3 shrink-0" />
                    ) : (
                      <AlertCircle className="size-3 shrink-0" />
                    )}
                    <span>{isVerified ? "Verified email" : "Unverified email"}</span>
                  </span>
                )}

                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                    isActive
                      ? "bg-success/10 text-success border-success/25"
                      : "bg-muted text-muted-foreground border-border/60"
                  }`}
                >
                  <ShieldCheck className="size-3 shrink-0" />
                  <span>{isActive ? "Active account" : "Inactive"}</span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            {shortId && (
              <button
                type="button"
                onClick={handleCopyId}
                title="Copy full account ID"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border/70 bg-secondary/40 hover:bg-secondary text-xs text-muted-foreground hover:text-foreground motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-[11px]">ID</span>
                <span className="font-mono font-semibold text-foreground">{shortId}</span>
                {copiedId ? (
                  <Check className="size-3 text-success" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsEditDialogOpen(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <Pencil className="size-3.5" />
              Edit profile
            </Button>
          </div>
        </div>
      </section>

      <ProfileEditDialog
        isOpen={isEditDialogOpen}
        onClose={() => setIsEditDialogOpen(false)}
        currentName={user.fullName}
        onUpdated={onUserUpdated}
      />
    </>
  );
};

export default ProfileHeader;
