import { useEffect, type RefObject } from "react";

/** Close an open menu on a press outside it, on Tab out of it, or on Escape
 * (which also puts focus back on the button that opened it). */
export function useDismiss(menu: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    function onOutside(event: Event) {
      if (!menu.current?.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      onClose();
      menu.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
    }
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu, open, onClose]);
}
