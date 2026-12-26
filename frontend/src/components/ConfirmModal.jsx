import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, Trash2, HelpCircle, ShieldAlert } from "lucide-react";
import { useFullscreenElement } from "@/hooks/useFullscreenElement";

const TYPE_CONFIG = {
  danger: {
    icon: ShieldAlert,
    iconColor: "text-destructive",
    iconBg: "bg-destructive/10",
    iconBorder: "border-destructive/20",
    confirmClass: "bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-lg shadow-destructive/20",
    confirmLabel: "Sign out",
  },
  warning: {
    icon: AlertTriangle,
    iconColor: "text-warning",
    iconBg: "bg-warning/10",
    iconBorder: "border-warning/20",
    confirmClass: "bg-warning text-warning-foreground hover:bg-warning/90 shadow-lg shadow-warning/20",
    confirmLabel: "Continue",
  },
  delete: {
    icon: Trash2,
    iconColor: "text-destructive",
    iconBg: "bg-destructive/10",
    iconBorder: "border-destructive/20",
    confirmClass: "bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-lg shadow-destructive/20",
    confirmLabel: "Delete",
  },
  info: {
    icon: HelpCircle,
    iconColor: "text-primary",
    iconBg: "bg-primary/10",
    iconBorder: "border-primary/20",
    confirmClass: "bg-primary text-primary-foreground hover:bg-primary/90 shadow-lg shadow-primary/20",
    confirmLabel: "Confirm",
  },
};

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== "function") return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true"
  );
}

export const ConfirmModal = ({
  isOpen,
  title,
  message,
  onConfirm,
  onCancel,
  type = "danger",
  confirmLabel,
  cancelLabel = "Cancel",
  isLoading = false,
  error = "",
  notice = "",
  secondaryLabel = null,
  onSecondary = null,
  returnFocusRef = null,
}) => {
  const fullscreenEl = useFullscreenElement();
  const reactId = useId();
  const titleId = `confirm-modal-title-${reactId}`;
  const descId = `confirm-modal-desc-${reactId}`;

  const dialogRef = useRef(null);
  const cancelBtnRef = useRef(null);
  const previousFocusRef = useRef(null);
  const wasOpenRef = useRef(false);
  const isLoadingRef = useRef(isLoading);
  const onCancelRef = useRef(onCancel);
  isLoadingRef.current = isLoading;
  onCancelRef.current = onCancel;

  const config = TYPE_CONFIG[type] || TYPE_CONFIG.danger;
  const Icon = config.icon;
  const btnLabel = confirmLabel || config.confirmLabel;

  // Manage initial focus on open, focus restoration on close, and Escape + Tab trapping
  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const target = returnFocusRef?.current || previousFocusRef.current;
        previousFocusRef.current = null;
        if (target && target.isConnected && typeof target.focus === "function") {
          target.focus();
        }
      }
      return undefined;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        returnFocusRef?.current ||
        (document.activeElement && document.activeElement !== document.body
          ? document.activeElement
          : null);
    }

    const focusTimer = setTimeout(() => {
      if (cancelBtnRef.current && !cancelBtnRef.current.disabled) {
        cancelBtnRef.current.focus();
        return;
      }
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogRef.current?.focus();
      }
    }, 0);

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        if (!isLoadingRef.current && typeof onCancelRef.current === "function") {
          event.preventDefault();
          event.stopPropagation();
          onCancelRef.current();
        }
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const isInside = dialogRef.current.contains(active);

      if (event.shiftKey) {
        if (!isInside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!isInside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, returnFocusRef]);

  const modalNode = (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-4 sm:p-6"
          data-slot="confirm-modal-portal"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => {
              if (!isLoading && typeof onCancel === "function") {
                onCancel();
              }
            }}
            className="absolute inset-0 bg-black/60"
            aria-hidden="true"
          />

          {/* Modal */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            tabIndex={-1}
            initial={{ scale: 0.96, opacity: 0, y: 16 }}
            animate={{ scale: 1, opacity: 1, y: 0, transition: { type: "spring", damping: 28, stiffness: 380 } }}
            exit={{ scale: 0.96, opacity: 0, y: 10, transition: { duration: 0.14 } }}
            className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-border/60 bg-card shadow-2xl outline-none"
          >
            {/* Top accent line */}
            <div className={`h-px w-full ${type === "danger" || type === "delete" ? "bg-destructive/50" : type === "warning" ? "bg-warning/50" : "bg-primary/50"}`} />

            <div className="p-6">
              {/* Icon */}
              <div className={`w-12 h-12 rounded-xl ${config.iconBg} border ${config.iconBorder} flex items-center justify-center mb-5`}>
                <Icon size={22} className={config.iconColor} />
              </div>

              {/* Text */}
              <h3 id={titleId} className="text-[15px] font-bold text-foreground tracking-tight mb-1.5">
                {title}
              </h3>
              <p id={descId} className="text-[13px] text-muted-foreground leading-relaxed">
                {message}
              </p>

              {notice ? (
                <p className="mt-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-foreground leading-relaxed">
                  {notice}
                </p>
              ) : null}

              {error ? (
                <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive leading-relaxed">
                  {error}
                </p>
              ) : null}
            </div>

            {/* Actions */}
            <div className="px-6 pb-6 flex flex-col gap-2">
              <button
                type="button"
                disabled={isLoading}
                onClick={onConfirm}
                className={`w-full py-2.5 rounded-xl text-sm font-semibold motion-safe:transition-colors duration-150 motion-safe:active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${config.confirmClass}`}
              >
                {isLoading ? "Processing..." : btnLabel}
              </button>

              {secondaryLabel && typeof onSecondary === "function" ? (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={onSecondary}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold bg-warning/15 text-warning border border-warning/30 hover:bg-warning/25 motion-safe:transition-colors motion-safe:active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {secondaryLabel}
                </button>
              ) : null}

              <button
                ref={cancelBtnRef}
                type="button"
                disabled={isLoading}
                onClick={onCancel}
                className="w-full py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/60 motion-safe:transition-colors motion-safe:active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {cancelLabel}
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
