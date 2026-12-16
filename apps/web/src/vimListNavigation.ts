import { getClientSettings } from "./hooks/useSettings";

const MOTIONS: Record<string, "ArrowDown" | "ArrowUp"> = {
  j: "ArrowDown",
  n: "ArrowDown",
  k: "ArrowUp",
  p: "ArrowUp",
};

// Lists, menus, open comboboxes, and the composer while its suggestion menu is open.
const LIST_FOCUS_SELECTOR = [
  '[role="listbox"]',
  '[role="menu"]',
  '[role="combobox"]',
  '[aria-autocomplete="list"][aria-activedescendant]',
].join(", ");

function vimListMotion(event: KeyboardEvent): "ArrowDown" | "ArrowUp" | null {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) {
    return null;
  }
  const motion = MOTIONS[event.key.toLowerCase()];
  if (!motion) return null;
  const target = event.target;
  if (!(target instanceof Element) || target.closest(LIST_FOCUS_SELECTOR) === null) return null;
  return motion;
}

export function installVimListNavigation(target: Window) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!getClientSettings().vimListNavigation) return;
    const motion = vimListMotion(event);
    if (!motion) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    event.target?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: motion,
        code: motion,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  };
  target.addEventListener("keydown", onKeyDown, true);
  return () => target.removeEventListener("keydown", onKeyDown, true);
}
