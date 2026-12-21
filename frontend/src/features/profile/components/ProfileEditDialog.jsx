import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import userService from "@services/userService";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import { APP_CONFIG } from "@/config/branding";

export const ProfileEditDialog = ({ isOpen, onClose, currentName, onUpdated }) => {
  const [fullName, setFullName] = useState(currentName || "");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFullName(currentName || "");
      setError(null);
      setSuccess(false);
    }
  }, [isOpen, currentName]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = fullName.trim();
    if (trimmed.length < 2) {
      setError("Full name must be at least 2 characters.");
      return;
    }
    if (trimmed.length > 50) {
      setError("Full name cannot exceed 50 characters.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccess(false);

    try {
      const res = await userService.updateProfile({ fullName: trimmed });
      if (res?.success && res.user) {
        setSuccess(true);
        if (onUpdated) {
          onUpdated(res.user);
        }
        setTimeout(() => {
          onClose();
        }, 600);
      } else {
        setError(res?.message || "Failed to update profile.");
      }
    } catch (err) {
      setError(err?.message || "An unexpected error occurred.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={() => !isLoading && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">Edit Profile</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Update your public display name. This changes how you are addressed across {APP_CONFIG.shortName}.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {error && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-destructive/10 text-destructive text-xs font-medium border border-destructive/20">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-success/10 text-success text-xs font-medium border border-success/25">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Profile updated successfully!</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="fullName" className="text-xs font-medium text-foreground">
              Full Name
            </label>
            <Input
              id="fullName"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={PLACEHOLDERS.profile.fullName}
              maxLength={50}
              disabled={isLoading}
              className="text-sm"
              autoFocus
            />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Between 2 and 50 characters.</span>
              <span className="tabular-nums">{fullName.length} / 50</span>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isLoading || fullName.trim() === currentName}
            >
              {isLoading && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {isLoading ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ProfileEditDialog;
