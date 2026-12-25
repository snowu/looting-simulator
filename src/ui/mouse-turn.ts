/**
 * Flick to turn: a sideways flick of the captured mouse is one 90° turn.
 *
 * The view stays on its rails, so this is a gesture and not mouse look. Only
 * travel inside the last moment counts, which is what separates a flick from
 * a hand drifting while it clicks to swing and block.
 */

export type MouseSensitivity = 'low' | 'medium' | 'high';

/** Sideways travel, in pixels, that makes a turn. */
export const FLICK_PX: Record<MouseSensitivity, number> = { low: 170, medium: 100, high: 55 };

/** How much recent movement counts toward a flick. */
const WINDOW_MS = 160;
/** One sweep of the hand turns again only after this long, and… */
const REPEAT_MS = 260;
/** …this much further than the first turn took, so a big flick is still one turn. */
const REPEAT_FACTOR = 1.8;
/** After a turn, the hand springs back the other way: not a turn until this long after. */
const RETURN_MS = 300;
/** The hand has stopped: the next movement is a new flick. */
const REST_MS = 70;
/** Capturing the pointer reports a jump of its own: ignore this long after it. */
const SETTLE_MS = 250;
/** Nothing a hand does in one event. */
const SPIKE_PX = 500;

export class FlickTurn {
  private samples: { t: number; dx: number; dy: number }[] = [];
  private last = -Infinity;
  private firedAt = -Infinity;
  /** The way the sweep under way has already turned, or 0. */
  private turned: -1 | 0 | 1 = 0;
  private lastWay: -1 | 0 | 1 = 0;

  private deafUntil = -Infinity;

  /** The pointer was captured or let go at `t`. */
  reset(t: number): void {
    this.deafUntil = t + SETTLE_MS;
    this.samples = [];
    this.last = -Infinity;
    this.turned = 0;
  }

  /** Feed one mouse movement. Returns the turn it completes, if any. */
  move(dx: number, dy: number, t: number, sensitivity: MouseSensitivity): 'turnLeft' | 'turnRight' | null {
    if (t < this.deafUntil) return null;
    if (Math.abs(dx) > SPIKE_PX || Math.abs(dy) > SPIKE_PX) return null;
    if (t - this.last > REST_MS) {
      this.samples = [];
      this.turned = 0;
    }
    this.last = t;
    this.samples.push({ t, dx, dy });
    while (this.samples.length && t - this.samples[0].t > WINDOW_MS) this.samples.shift();
    let x = 0, y = 0;
    for (const s of this.samples) { x += s.dx; y += Math.abs(s.dy); }
    if (Math.abs(x) <= y) return null;
    const way = x < 0 ? -1 : 1;
    // The hand coming back to centre is not a turn back.
    if (way === -this.lastWay && t - this.firedAt < RETURN_MS) return null;
    const again = this.turned !== 0;
    if (again && (way !== this.turned || t - this.firedAt < REPEAT_MS)) return null;
    if (Math.abs(x) < FLICK_PX[sensitivity] * (again ? REPEAT_FACTOR : 1)) return null;
    this.samples = [];
    this.firedAt = t;
    this.turned = way;
    this.lastWay = way;
    return way < 0 ? 'turnLeft' : 'turnRight';
  }
}

// ---------------------------------------------------------------------------
// Preferences: these follow the device, like brightness and the touch controls.
// ---------------------------------------------------------------------------

export interface MousePrefs {
  flick: boolean;
  sensitivity: MouseSensitivity;
}

export const MOUSE_PREFS_DEFAULT: MousePrefs = { flick: true, sensitivity: 'medium' };
const KEY = 'looting-simulator-mouse-prefs';

function load(): MousePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<MousePrefs>;
    return {
      flick: typeof v.flick === 'boolean' ? v.flick : MOUSE_PREFS_DEFAULT.flick,
      sensitivity: v.sensitivity && Object.hasOwn(FLICK_PX, v.sensitivity) ? v.sensitivity : MOUSE_PREFS_DEFAULT.sensitivity,
    };
  } catch {
    return { ...MOUSE_PREFS_DEFAULT };
  }
}

let prefs = load();

export function mousePrefs(): MousePrefs {
  return prefs;
}

export function setMousePrefs(patch: Partial<MousePrefs>): void {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Storage blocked: the choice holds for this session only.
  }
}
