/**
 * Defences for «the mouse does nothing» (keyboard still works):
 * 1. A transparent full-screen layer that is not a dialog catches the clicks: it is switched to pointer-events:none.
 * 2. The screen is re-rendered or shifts between pressing and releasing the button: the control under the pointer is a
 *    new element (or has moved), so the browser never sends the click. The click is then sent to that control.
 */

export type LayerFacts = {
  position: string;
  pointerEvents: string;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  transparent: boolean;
  insideDialog: boolean;
  hasControls: boolean;
};

/** A fixed/absolute box over most of the window, with nothing to click in it, that is not part of a dialog. */
export function isStrayCover(facts: LayerFacts) {
  if (facts.insideDialog || facts.hasControls || facts.pointerEvents === "none") return false;
  if (facts.position !== "fixed" && facts.position !== "absolute" && facts.position !== "sticky") return false;
  return facts.width >= facts.viewportWidth * 0.8 && facts.height >= facts.viewportHeight * 0.8 && facts.transparent;
}

/** A press and release at (almost) the same spot is a click, not a drag. */
export function isStationary(downX: number, downY: number, upX: number, upY: number, tolerance = 6) {
  return Math.hypot(upX - downX, upY - downY) <= tolerance;
}

export type ControlFacts = { tag: string; text: string; href: string; type: string };

/** The control the button was pressed on and the one it was released on are the same control, re-created. */
export function sameControl(pressed: ControlFacts, released: ControlFacts) {
  return pressed.tag === released.tag
    && pressed.href === released.href
    && pressed.type === released.type
    && pressed.text.trim() === released.text.trim();
}

const CONTROL = 'a[href],button,[role="button"],[role="menuitem"],[role="tab"],summary';
const DIALOG = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-sonner-toaster]';

function controlFacts(element: Element): ControlFacts {
  return {
    tag: element.tagName,
    text: element.textContent ?? "",
    href: element.getAttribute("href") ?? "",
    type: element.getAttribute("type") ?? "",
  };
}

function isTransparent(style: CSSStyleDeclaration) {
  const color = style.backgroundColor;
  return (color === "transparent" || /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(color)) && style.backgroundImage === "none";
}

export function startClickRescue(doc: Document = document) {
  const win = doc.defaultView ?? window;
  let pressed: { control: Element; facts: ControlFacts; x: number; y: number } | null = null;

  const onDown = (event: PointerEvent) => {
    pressed = null;
    const top = doc.elementFromPoint(event.clientX, event.clientY);
    if (!top) return;
    const control = top.closest(CONTROL);
    if (control) pressed = { control, facts: controlFacts(control), x: event.clientX, y: event.clientY };
    else {
      const style = win.getComputedStyle(top);
      const rect = top.getBoundingClientRect();
      const stray = isStrayCover({
        position: style.position,
        pointerEvents: style.pointerEvents,
        width: rect.width,
        height: rect.height,
        viewportWidth: win.innerWidth,
        viewportHeight: win.innerHeight,
        transparent: isTransparent(style),
        insideDialog: Boolean(top.closest(DIALOG)),
        hasControls: Boolean(top.querySelector(CONTROL)) || top === doc.body || top === doc.documentElement || top.id === "root",
      });
      if (stray) {
        (top as HTMLElement).style.pointerEvents = "none";
        top.setAttribute("data-stray-cover", "released");
      }
    }
  };

  const onUp = (event: PointerEvent) => {
    const start = pressed;
    pressed = null;
    if (!start || !isStationary(start.x, start.y, event.clientX, event.clientY)) return;
    const under = doc.elementFromPoint(event.clientX, event.clientY);
    if (start.control.isConnected) {
      // The control moved away from the pointer between press and release (the screen shifted): the browser sends
      // no click. The person pressed on it, so click it.
      if (under && !start.control.contains(under) && !under.contains(start.control)) win.setTimeout(() => (start.control as HTMLElement).click(), 0);
      return;
    }
    const target = under?.closest(CONTROL);
    if (!target || !sameControl(start.facts, controlFacts(target))) return;
    win.setTimeout(() => (target as HTMLElement).click(), 0);
  };

  doc.addEventListener("pointerdown", onDown, true);
  doc.addEventListener("pointerup", onUp, true);
  return () => {
    doc.removeEventListener("pointerdown", onDown, true);
    doc.removeEventListener("pointerup", onUp, true);
  };
}
