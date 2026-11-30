/**
 * Whether Esc should close a non-modal side panel at the page edge (the file reader, the matrix template panel).
 * The panel leaves the key alone when something already handled it (an open menu, a field's own Escape), when a
 * modal dialog is open above the page (its Esc is its own), or when the key was pressed in a field, where Esc must
 * not throw away what is being typed.
 */
export function sidePanelEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return false;
  const target = event.target;
  return !(target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)));
}
