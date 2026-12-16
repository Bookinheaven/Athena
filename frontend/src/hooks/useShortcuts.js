import { useEffect, useRef } from "react";

function isTypingTarget(target) {
  if (!target) return false;
  const tagName = target.tagName;
  return (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    Boolean(target.isContentEditable) ||
    Boolean(target.closest?.(".ProseMirror"))
  );
}

export const useShortcuts = ({
  onToggleCommandPalette,
  onToggleCheatSheet,
  onEscape,
  customShortcuts = [],
  disabled = false,
}) => {
  const optionsRef = useRef({
    onToggleCommandPalette,
    onToggleCheatSheet,
    onEscape,
    customShortcuts,
  });
  optionsRef.current = {
    onToggleCommandPalette,
    onToggleCheatSheet,
    onEscape,
    customShortcuts,
  };

  useEffect(() => {
    if (disabled) return undefined;

    const handleKeyDown = (event) => {
      const {
        onToggleCommandPalette: togglePalette,
        onToggleCheatSheet: toggleCheatSheet,
        onEscape: escapeHandler,
        customShortcuts: activeCustomShortcuts = [],
      } = optionsRef.current;

      // Escape key closes modals
      if (event.key === "Escape") {
        if (escapeHandler) escapeHandler(event);
        return;
      }

      // Cmd+K or Ctrl+K for Command Palette (works globally even in inputs)
      if ((event.metaKey || event.ctrlKey) && event.key?.toLowerCase() === "k") {
        event.preventDefault();
        if (togglePalette) togglePalette(event);
        return;
      }

      // Ignore single character shortcuts when typing in inputs/textareas/rich editors
      if (isTypingTarget(event.target)) return;

      // ? key triggers Shortcuts Cheat Sheet
      if (event.key === "?" || (event.shiftKey && event.key === "/")) {
        event.preventDefault();
        if (toggleCheatSheet) toggleCheatSheet(event);
        return;
      }

      // Execute custom shortcuts
      const pressedKey = event.key?.toLowerCase();
      if (!pressedKey) return;

      for (const shortcut of activeCustomShortcuts) {
        const keyMatch = shortcut.key.toLowerCase() === pressedKey;
        const ctrlMatch = !!shortcut.ctrl === (event.metaKey || event.ctrlKey);
        const shiftMatch = !!shortcut.shift === event.shiftKey;
        const altMatch = !!shortcut.alt === event.altKey;

        if (keyMatch && ctrlMatch && shiftMatch && altMatch) {
          event.preventDefault();
          if (shortcut.action) shortcut.action(event);
          break;
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disabled]);
};

export default useShortcuts;
