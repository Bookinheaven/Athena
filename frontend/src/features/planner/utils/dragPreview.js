/**
 * Creates a compact, opaque offscreen drag ghost for HTML5 drag-and-drop and registers
 * it via `dataTransfer.setDragImage`. Prevents Chromium/Electron from snapshotting
 * sticky ancestor headers or surrounding page sections during planner drags.
 *
 * Safe to invoke in SSR / Node test environments where `document` or `setDragImage`
 * may be unavailable.
 */
export function attachCompactDragPreview(
  event,
  { title = "Schedule item", subtitle = "", accent = "primary" } = {}
) {
  const dataTransfer = event?.dataTransfer;
  if (
    typeof document === "undefined" ||
    !document.body ||
    !dataTransfer ||
    typeof dataTransfer.setDragImage !== "function"
  ) {
    return null;
  }

  const container = document.createElement("div");
  container.setAttribute("data-drag-preview", "true");
  const accentColor = accent === "routine" ? "var(--info)" : "var(--primary)";

  Object.assign(container.style, {
    position: "fixed",
    top: "-9999px",
    left: "-9999px",
    pointerEvents: "none",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    maxWidth: "240px",
    padding: "7px 11px",
    borderRadius: "10px",
    backgroundColor: "var(--card, #18181b)",
    color: "var(--card-foreground, #fafafa)",
    border: "1px solid var(--border, #27272a)",
    borderLeft: `3px solid ${accentColor}`,
    boxShadow: "0 8px 20px rgba(0, 0, 0, 0.28)",
    fontSize: "12px",
    fontWeight: "600",
    lineHeight: "1.25",
    zIndex: "9999",
  });

  const textWrap = document.createElement("div");
  Object.assign(textWrap.style, {
    minWidth: "0",
    display: "flex",
    flexDirection: "column",
    gap: "1px",
  });

  const titleEl = document.createElement("div");
  titleEl.textContent = String(title || "Schedule item");
  Object.assign(titleEl.style, {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });
  textWrap.appendChild(titleEl);

  if (subtitle) {
    const subEl = document.createElement("div");
    subEl.textContent = String(subtitle);
    Object.assign(subEl.style, {
      fontSize: "10px",
      fontWeight: "500",
      color: "var(--muted-foreground, #a1a1aa)",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    });
    textWrap.appendChild(subEl);
  }

  container.appendChild(textWrap);
  document.body.appendChild(container);

  try {
    dataTransfer.setDragImage(container, 18, 18);
  } catch {
    // Ignore non-browser mock DataTransfer errors
  }

  const cleanup = () => {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  };

  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      cleanup();
    });
  } else {
    setTimeout(cleanup, 0);
  }

  return container;
}
