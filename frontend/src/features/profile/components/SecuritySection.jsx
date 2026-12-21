import React, { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@contexts/AuthContext";
import authService from "@services/authService";
import { PLACEHOLDERS } from "@/constants/placeholders.js";

const SPECIAL_REGEX = /[!@#$%^&*()_\-+=[{\]};:'",<.>/?\\|`~]/;

export const SecuritySection = () => {
  const navigate = useNavigate();
  const { notifyPasswordChanged } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  const rules = useMemo(
    () => [
      { label: "8+ characters", met: newPassword.length >= 8 },
      { label: "Upper & lowercase", met: /[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword) },
      { label: "At least one number", met: /\d/.test(newPassword) },
      { label: "Special symbol", met: SPECIAL_REGEX.test(newPassword) },
    ],
    [newPassword]
  );

  const allRulesMet = rules.every((r) => r.met);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (!currentPassword) {
      setError("Please enter your current password.");
      return;
    }

    if (!allRulesMet) {
      setError(
        "New password must be at least 8 characters and include uppercase, lowercase, a number, and a special character."
      );
      return;
    }

    if (currentPassword === newPassword) {
      setError("New password must be different from your current password.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }

    setIsLoading(true);

    try {
      const res = await authService.changePassword(currentPassword, newPassword);
      if (res?.success) {
        setSuccess(true);
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        if (res?.reauthRequired) {
          notifyPasswordChanged();
          navigate("/login", {
            replace: true,
            state: { message: "Password updated successfully! Please sign in again." },
          });
        }
      } else {
        setError(res?.message || "Failed to change password.");
      }
    } catch (err) {
      setError(err?.message || "Failed to update password. Please check your current password.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="rounded-2xl border border-border/70 bg-card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-border/60 px-6 py-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-secondary text-foreground shrink-0">
          <KeyRound className="size-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-foreground tracking-tight">
            Security &amp; Password
          </h2>
          <p className="text-xs text-muted-foreground">
            Changing your password signs out other active devices.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-4">
        {error && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-destructive/10 text-destructive text-xs font-medium border border-destructive/25">
            <AlertCircle className="size-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-success/10 text-success text-xs font-medium border border-success/25">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>Password updated successfully!</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="currentPassword" className="text-xs font-medium text-foreground">
            Current Password
          </label>
          <div className="relative">
            <Input
              id="currentPassword"
              type={showCurrent ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={PLACEHOLDERS.auth.currentPassword}
              disabled={isLoading}
              className="pr-10 text-sm"
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowCurrent((p) => !p)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label={showCurrent ? "Hide current password" : "Show current password"}
            >
              {showCurrent ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="newPassword" className="text-xs font-medium text-foreground">
              New Password
            </label>
            <div className="relative">
              <Input
                id="newPassword"
                type={showNew ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={PLACEHOLDERS.auth.newPassword}
                disabled={isLoading}
                className="pr-10 text-sm"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowNew((p) => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label={showNew ? "Hide new password" : "Show new password"}
              >
                {showNew ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirmPassword" className="text-xs font-medium text-foreground">
              Confirm New Password
            </label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showConfirm ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={PLACEHOLDERS.auth.confirmPassword}
                disabled={isLoading}
                className="pr-10 text-sm"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((p) => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label={showConfirm ? "Hide confirmation password" : "Show confirmation password"}
              >
                {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Live password requirement checklist */}
        {newPassword.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {rules.map((rule) => (
              <div
                key={rule.label}
                className={`flex items-center gap-1.5 text-[11px] font-medium ${
                  rule.met ? "text-success" : "text-muted-foreground"
                }`}
              >
                <span
                  className={`flex size-3.5 items-center justify-center rounded-full border ${
                    rule.met
                      ? "bg-success/15 border-success/40 text-success"
                      : "border-border/80"
                  }`}
                >
                  {rule.met && <Check className="size-2.5 stroke-[3]" />}
                </span>
                <span>{rule.label}</span>
              </div>
            ))}
          </div>
        )}

        <div className="pt-1 flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={isLoading || !currentPassword || !newPassword || !confirmPassword}
          >
            {isLoading && <Loader2 className="mr-1.5 size-3.5 motion-safe:animate-spin" />}
            {isLoading ? "Updating..." : "Update Password"}
          </Button>
        </div>
      </form>
    </section>
  );
};

export default SecuritySection;
