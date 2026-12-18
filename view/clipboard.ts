// New code: copying text from the view.

/**
 * Copies `text` to the clipboard; false when neither way worked. Mirador gives the app's frame no
 * `allow="clipboard-write"`, so the async clipboard can refuse (or be missing): then a hidden textarea and
 * `execCommand("copy")` do it, as they did before the async API.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused: try the old way.
    }
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position: fixed; top: 0; left: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none;";
  document.body.append(area);
  try {
    area.focus();
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    // The textarea took the focus (and the editor's keys with it): give it back.
    previous?.focus();
  }
}
