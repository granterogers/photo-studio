/** Capture a pointer if the browser allows it (synthetic or already-released pointers throw). */
export function capture(el: Element | EventTarget | null, pointerId: number) {
  try {
    (el as HTMLElement | null)?.setPointerCapture?.(pointerId);
  } catch {
    /* not capturable; dragging still works while the pointer stays over the element */
  }
}
