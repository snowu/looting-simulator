/**
 * Pointer lock while delving: the cursor disappears and the mouse stays
 * pinned to the view, so there is no arrow drifting over the dungeon (or
 * onto the next monitor). The game never aims with the mouse: it clicks to
 * swing and block, and a sideways flick turns you (`mouse-turn.ts`), which
 * only works while the mouse is captured here.
 *
 * The browser owns the exit: Esc always lets go, and opening any overlay
 * lets go too, so menus and the HUD stay clickable. Closing the overlay takes
 * the mouse back, and so does clicking the view or pressing a play key. Where the API is missing or refuses (touch devices, iframes
 * without permission), every call is a silent no-op and the cursor stays.
 */
export class PointerLock {
  /** An overlay has the mouse and gives it back when it closes. */
  private lent = false;

  constructor(private canvas: HTMLElement) {}

  /** Pin the mouse. Call from a click gesture, when play input is live. */
  request(): void {
    if (typeof document === 'undefined') return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const done = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (done && typeof done.catch === 'function') done.catch(() => {});
    } catch {
      // Refused: the cursor just stays.
    }
  }

  /** Let go for an overlay, to be taken back by `resume` once it closes. */
  lend(): void {
    if (this.locked) this.lent = true;
    this.release(true);
  }

  /** Take the mouse back if an overlay borrowed it. Browsers allow this without a click. */
  resume(): void {
    if (!this.lent) return;
    this.lent = false;
    this.request();
  }

  /** Let go, if held. */
  release(lending = false): void {
    if (!lending) this.lent = false;
    if (typeof document === 'undefined') return;
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Nothing to do: there is no cursor to free.
      }
    }
  }

  get locked(): boolean {
    return typeof document !== 'undefined' && document.pointerLockElement === this.canvas;
  }
}
