import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { X, Plus, Trash2, AlertTriangle } from "lucide-react";
import { useAuth } from "@contexts/AuthContext";
import { useMultiAccount } from "@contexts/MultiAccountContext";
import LoadingSpinner from "@/components/LoadingSpinner/LoadingSpinner";
import { useFullscreenElement } from "@/hooks/useFullscreenElement";

const AccountSwitcherModal = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const fullscreenEl = useFullscreenElement();
  const { savedAccounts, persistentStorageAvailable, switchAccount, removeAccount, switching } =
    useMultiAccount();

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !switching) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, switching]);

  if (!isOpen) return null;

  const handleSelectAccount = async (acc) => {
    const targetId = acc?.id || acc?._id;
    const currentId = user?.id;
    if (targetId && targetId === currentId) {
      onClose();
      return;
    }

    const res = await switchAccount(acc);
    if (res?.success) {
      onClose();
      navigate("/dashboard");
    } else if (res?.requireLogin || !res?.success) {
      onClose();
      navigate("/login", {
        state: {
          prefillEmail: acc.email || acc.username,
          switchingAccount: true,
          targetAccountId: targetId,
        },
      });
    }
  };

  const handleAddAccount = () => {
    onClose();
    navigate("/login", {
      state: {
        addingAccount: true,
      },
    });
  };

  const modalNode = (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs select-none"
          onClick={() => !switching && onClose?.()}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="switch-workspace-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-popover text-popover-foreground border border-border rounded-2xl shadow-2xl overflow-hidden flex flex-col"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-border/70 flex items-center justify-between gap-3">
              <div>
                <h3
                  id="switch-workspace-title"
                  className="text-sm font-semibold text-foreground"
                >
                  Switch Workspace
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Select an account or add another workspace profile.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close switch workspace"
                onClick={onClose}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Storage warning */}
            {!persistentStorageAvailable && (
              <div className="mx-3 mt-3 px-3 py-2 rounded-xl bg-warning/10 border border-warning/25 text-[11px] text-warning flex items-start gap-2">
                <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                <span>
                  Secure OS keyring encryption is unavailable on this system. Linked sessions are kept in memory only until the app closes.
                </span>
              </div>
            )}

            {/* Account List */}
            <div className="p-3 max-h-72 overflow-y-auto space-y-1.5">
              {savedAccounts.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  No saved accounts found.
                </div>
              ) : (
                savedAccounts.map((acc) => {
                  const targetId = acc?.id || acc?._id;
                  const currentId = user?.id;
                  const isActive = targetId && targetId === currentId;
                  const initial = acc.fullName
                    ? acc.fullName.charAt(0).toUpperCase()
                    : acc.username?.charAt(0).toUpperCase() || "?";

                  return (
                    <div
                      key={targetId || acc.username}
                      role="button"
                      tabIndex={0}
                      onClick={() => !switching && handleSelectAccount(acc)}
                      onKeyDown={(e) => {
                        if ((e.key === "Enter" || e.key === " ") && !switching) {
                          e.preventDefault();
                          handleSelectAccount(acc);
                        }
                      }}
                      className={`group flex items-center justify-between p-3 rounded-xl border motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isActive
                          ? "bg-secondary/65 border-border"
                          : "bg-transparent border-transparent hover:bg-secondary/40 hover:border-border/70"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`size-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 border ${
                            isActive
                              ? "bg-primary text-primary-foreground border-primary/40"
                              : "bg-secondary text-secondary-foreground border-border/60 group-hover:bg-accent"
                          }`}
                        >
                          {initial}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-foreground truncate">
                              {acc.fullName || acc.username}
                            </span>
                            {isActive && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-success/10 text-success border border-success/25 shrink-0">
                                <span className="size-1.5 rounded-full bg-success" />
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {acc.email}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        {switching && isActive ? (
                          <LoadingSpinner size="small" text="" />
                        ) : !isActive ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeAccount(targetId);
                            }}
                            aria-label={`Remove ${acc.fullName || acc.username}`}
                            title="Remove account"
                            className="p-1.5 rounded-lg text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive hover:bg-destructive/10 motion-safe:transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="p-3 border-t border-border/70 bg-secondary/25">
              <button
                type="button"
                onClick={handleAddAccount}
                className="w-full py-2 px-3 rounded-xl border border-dashed border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:border-primary/50 hover:bg-secondary/60 motion-safe:transition-colors flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Plus className="size-3.5" />
                <span>Add another workspace account</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  const portalTarget =
    fullscreenEl || (typeof document !== "undefined" ? document.body : null);
  return portalTarget ? createPortal(modalNode, portalTarget) : modalNode;
};

export default AccountSwitcherModal;
