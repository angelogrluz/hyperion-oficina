/**
 * A modal dialog sets «pointer-events: none» on <body> while it is open. When the sheet is re-created while
 * the dialog is open (for example the obra changes state during invoicing), the dialog disappears without
 * giving the clicks back and the whole page ignores the mouse until reload (the keyboard still works).
 */
export function pointerLockIsStuck(bodyPointerEvents: string, openOverlays: number) {
  return bodyPointerEvents === "none" && openOverlays === 0;
}

const OVERLAY = '[role="dialog"],[role="alertdialog"],[role="menu"],[data-radix-popper-content-wrapper],[data-slot="dialog-content"]';

/** Starts watching <body>; gives the mouse back when no dialog is open any more. Returns a stop function. */
export function startPointerGuard(doc: Document = document) {
  let timer: number | undefined;
  const check = () => {
    timer = undefined;
    if (pointerLockIsStuck(doc.body.style.pointerEvents, doc.querySelectorAll(OVERLAY).length)) {
      doc.body.style.pointerEvents = "";
      doc.body.removeAttribute("data-scroll-locked");
    }
  };
  const schedule = () => {
    if (timer === undefined) timer = window.setTimeout(check, 250);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, { attributes: true, attributeFilter: ["style", "data-scroll-locked"], childList: true, subtree: true });
  schedule();
  return () => {
    observer.disconnect();
    if (timer !== undefined) window.clearTimeout(timer);
  };
}
