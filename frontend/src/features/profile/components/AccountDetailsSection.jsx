import React, { useState } from "react";
import {
  User,
  AtSign,
  Mail,
  ShieldCheck,
  CalendarDays,
  Clock3,
  Globe2,
  Copy,
  Check,
} from "lucide-react";

export const AccountDetailsSection = ({ user }) => {
  if (!user) return null;

  const formatDate = (date) => {
    if (!date) return "—";
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  const formatDateTime = (date) => {
    if (!date) return "—";
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  };

  return (
    <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
      <div className="border-b border-border/60 px-6 py-4">
        <h2 className="text-sm font-semibold text-foreground tracking-tight">
          Account Details
        </h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Personal identity, timezone, and recent sign-in timestamps.
        </p>
      </div>

      <div className="divide-y divide-border/45 px-6">
        <InfoRow icon={User} label="Full Name" value={user.fullName} />
        <InfoRow
          icon={AtSign}
          label="Username"
          value={`@${user.username}`}
          copyValue={user.username}
        />
        <InfoRow
          icon={Mail}
          label="Email"
          value={user.email}
          copyValue={user.email}
        />
        <InfoRow
          icon={ShieldCheck}
          label="Role"
          value={(user.accountType || user.type || "user").replace(/^./, (c) => c.toUpperCase())}
        />
        <InfoRow
          icon={Globe2}
          label="Timezone"
          value={user.settings?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"}
        />
        <InfoRow
          icon={CalendarDays}
          label="Member Since"
          value={formatDate(user.createdAt)}
        />
        <InfoRow
          icon={Clock3}
          label="Last Sign-In"
          value={formatDateTime(user.lastLogin)}
        />
      </div>
    </section>
  );
};

function InfoRow({ icon: Icon, label, value, copyValue }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!copyValue || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(copyValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="flex items-center justify-between gap-4 py-3 text-sm">
      <div className="flex items-center gap-2.5 text-muted-foreground shrink-0">
        <Icon className="size-4 text-muted-foreground/75" />
        <span className="text-xs font-medium">{label}</span>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <span className="text-xs sm:text-sm font-medium text-foreground truncate">
          {value || "—"}
        </span>
        {copyValue && (
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy ${label}`}
            className="p-1 rounded-md text-muted-foreground/70 hover:text-foreground hover:bg-secondary motion-safe:transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
}

export default AccountDetailsSection;
