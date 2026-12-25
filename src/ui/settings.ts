import { GameState } from '../state/game-state';
import { mendAllGear } from '../systems/run';
import { DIFFICULTIES, DIFFICULTY_IDS, difficultyOf } from '../data/difficulty';
import { audio } from '../audio/sfx';
import { BRIGHTNESS_MAX, BRIGHTNESS_MIN, applyBrightnessGain, brightness, brightnessToPercent, percentToBrightness } from '../render/brightness';
import { btn, closeOverlays, h, isTouchMode, mountOverlay } from './dom';
import { MousePrefs, mousePrefs, setMousePrefs } from './mouse-turn';
import { TouchPrefs, touchPrefs } from './touch-prefs';
import { TILT_THRESHOLDS, requestTilt, tiltReading } from './tilt';
import { BugReportCtx, bugReportPanel } from './bug-report';

/**
 * Settings, behind the gear in the town header, on the title screen, and in
 * the dungeon HUD.
 *
 * Bleakmere shows everything: the difficulty switch, audio, and the full
 * account panel. The title screen and the dungeon show only audio and login —
 * difficulty lives in Bleakmere alone, so it can only be changed between
 * delves, never mid-run or before a save exists. The header keeps only the
 * compact sync status (or a Connect button). Same overlay pattern as the
 * patch notes: backdrop or Escape closes it.
 */

export interface SettingsCtx {
  state: () => GameState;
  save: () => void;
  toast: (text: string, color?: string, href?: string) => void;
  /** The persistent account element, moved in here while open. */
  account: () => HTMLElement | null;
  /** Town refreshes behind the modal (e.g. the header sync status). */
  onClose: () => void;
  /**
   * Show the difficulty switch. True in Bleakmere, false everywhere else —
   * the title screen and the dungeon get audio + login only.
   */
  showDifficulty?: boolean;
  /** Where "Report a bug" gets its facts and screenshot. Absent hides the button. */
  report?: Pick<BugReportCtx, 'source' | 'screenshot' | 'direct'>;
  /** Back to the title screen and its save slots. Absent (on the title itself) hides the button. */
  mainMenu?: { go: () => void; note: string };
}

/** What a save can be switched between in town. Hardcore is chosen at creation only. */
const SWITCHABLE = DIFFICULTY_IDS.filter((id) => !DIFFICULTIES[id].oneLife);

/** True while the settings modal is open. The dungeon loop uses it to pause. */
export function isSettingsOpen(): boolean {
  return document.querySelector('.settings-wrap') !== null;
}

/**
 * Eight square teeth, a solid rim and a hub you can see through, on the same
 * 16px grid and in the same flat ink as the fullscreen icon beside it, so the
 * two corner buttons read as one set. Symmetric on every axis.
 */
const GEAR_ICON =
  '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M6 0h4v3H6zM2 2h2v1H2zM12 2h2v1H12zM2 3h12v1H2zM3 4h10v2H3zM0 6h6v4H0zM10 6h6v4H10zM3 10h10v2H3zM2 12h12v1H2zM2 13h2v1H2zM6 13h4v3H6zM12 13h2v1H12z"/></svg>';

/**
 * The gear button, shared by town, title and dungeon so all three open the
 * same modal. It wears the fullscreen button's box (`.corner-btn`): same
 * size, frame and gold hover, wherever it sits.
 */
export function settingsGearButton(onOpen: () => void, title: string, size = 18): HTMLButtonElement {
  const el = h('button', { class: 'corner-btn gear-btn', onclick: () => onOpen() });
  el.title = title;
  el.setAttribute('aria-label', title);
  el.innerHTML = GEAR_ICON;
  el.style.setProperty('--icon', `${size}px`);
  return el;
}

export function openSettings(ctx: SettingsCtx): void {
  closeSettings();
  audio.play('ui');
  const showDifficulty = ctx.showDifficulty ?? true;
  const wrap = h('div', { class: 'modal-wrap settings-wrap' });
  const difficultyBox = h('div', {});
  const accountBox = h('div', {});

  /**
   * One row per difficulty, both always rendered: button on the left, what it
   * means on the right. Switching only flips the highlight class in place, so
   * the text below never moves — the two descriptions are very different
   * lengths, and swapping one for the other shoved the whole modal around.
   */
  function renderDifficulty(): void {
    const s = ctx.state();
    const running = !!s.run && s.run.outcome === 'active';
    // Mid-delve the highlight follows the run snapshot, not town state — the
    // buttons are locked anyway, so this is just saying what you are on.
    const current = running ? difficultyOf(s.run?.difficulty ?? s.difficulty).id : s.difficulty;
    // One life is a vow made when the save begins: a Hardcore save cannot be
    // switched off it (that would be a spare life), and no other save can be
    // switched onto it. So a Hardcore save just says what it is.
    if (difficultyOf(s.difficulty).oneLife) {
      difficultyBox.replaceChildren(
        h('h3', { text: 'Difficulty' }),
        h('div', { class: 'diff-row' }, btn(DIFFICULTIES.hardcore.name, () => {}, 'small primary', true), h('span', { class: 'dim small', text: DIFFICULTIES.hardcore.description })),
      );
      return;
    }
    difficultyBox.replaceChildren(
      h('h3', { text: 'Difficulty' }),
      ...SWITCHABLE.map((id) => {
        const def = DIFFICULTIES[id];
        const el = btn(
          def.name,
          () => {
            if (ctx.state().run?.outcome === 'active') return;
            ctx.state().difficulty = id;
            // Nothing wears on Normal: whatever Hard left worn is mended now.
            if (!def.gearWears) mendAllGear(ctx.state());
            ctx.save();
            ctx.toast(`Difficulty: ${def.name}. ${def.tagline}`, '#9ab0d8');
            paintSelection();
          },
          'small',
          running,
        );
        el.title = running ? `${def.name} (locked mid-delve)` : `Play on ${def.name}`;
        return h(
          'div',
          { class: 'diff-row' },
          el,
          h('span', { class: 'dim small', text: def.description }),
        );
      }),
      ...(running
        ? [h('p', {
            class: 'dim small',
            text: `Delving on ${DIFFICULTIES[current].name} — locked until you return to town, so a bad fight cannot be softened halfway.`,
          })]
        : []),
    );
    paintSelection();
  }

  /** Flip the highlight without rebuilding: no reflow, no jumping text. */
  function paintSelection(): void {
    const s = ctx.state();
    const running = !!s.run && s.run.outcome === 'active';
    const current = running ? difficultyOf(s.run?.difficulty ?? s.difficulty).id : s.difficulty;
    if (difficultyOf(s.difficulty).oneLife) return;
    const rows = difficultyBox.querySelectorAll('.diff-row');
    SWITCHABLE.forEach((id, i) => {
      rows[i]?.querySelector('button')?.classList.toggle('primary', current === id);
    });
  }

  /**
   * Volume slider plus mute toggle. Dragging the slider above zero unmutes —
   * a slider at 60 that stays silent is a bug report waiting to happen — and
   * the preview blip fires on release, not on every tick, so dragging does
   * not stutter the very thing being adjusted.
   */
  function audioBox(): HTMLElement {
    const muteBtn = btn(audio.muted ? '🔇 Muted' : '🔊 Sound on', () => {
      audio.unlock();
      audio.toggleMute();
      syncAudio();
      audio.play('ui');
    }, 'small');
    const pct = h('span', { class: 'dim small audio-pct' });
    const slider = h('input', {
      class: 'audio-slider',
      attrs: { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(audio.volume * 100)) },
    }) as HTMLInputElement;
    slider.title = 'Volume';
    slider.setAttribute('aria-label', 'Volume');

    function syncAudio(): void {
      slider.value = String(Math.round(audio.volume * 100));
      pct.textContent = audio.muted ? 'Muted' : `${slider.value}%`;
      muteBtn.textContent = audio.muted ? '🔇 Muted' : '🔊 Sound on';
      muteBtn.classList.toggle('primary', !audio.muted);
    }

    slider.addEventListener('input', () => {
      audio.unlock();
      audio.setVolume(Number(slider.value) / 100);
      if (Number(slider.value) > 0 && audio.muted) audio.setMuted(false);
      syncAudio();
    });
    slider.addEventListener('change', () => audio.play('ui'));
    syncAudio();
    return h(
      'div',
      {},
      h('h3', { style: 'margin-top:10px', text: 'Audio' }),
      h('div', { class: 'audio-row' }, muteBtn, slider, pct),
    );
  }

  /**
   * Display brightness: a gamma lift on the 3D view, live as you drag.
   * The strip below is the AAA calibration pattern in miniature — drag until
   * the left square is barely visible and the middle one is clear. That lands
   * the black level for *this* screen in *this* light, which is the whole
   * point: brightness is a property of the device and the room, so it is
   * stored on the device (like volume) and never in the save. Cosmetic only:
   * it moves no fog plane and grants no light radius.
   */
  function displayBox(): HTMLElement {
    const pct = h('span', { class: 'dim small audio-pct' });
    const slider = h('input', {
      class: 'audio-slider',
      attrs: {
        type: 'range',
        min: String(Math.round(BRIGHTNESS_MIN * 100)),
        max: String(Math.round(BRIGHTNESS_MAX * 100)),
        step: '1',
        value: String(brightnessToPercent(brightness.get())),
      },
    }) as HTMLInputElement;
    slider.title = 'Brightness (gamma): lifts the shadows without greying the black';
    slider.setAttribute('aria-label', 'Brightness (gamma)');
    const resetBtn = btn('Reset', () => {
      brightness.reset();
      syncDisplay();
    }, 'small');
    // Near-black, dark, mid: the curve pins 0 and 1 and moves these.
    const bases = [0.015, 0.06, 0.16];
    const swatches = bases.map((g) => h('div', { class: 'brightness-swatch' }));
    const strip = h('div', { class: 'brightness-calib' }, ...swatches);

    function paintSwatches(b: number): void {
      swatches.forEach((el, i) => {
        const g = Math.round(applyBrightnessGain(bases[i], b) * 255);
        el.style.background = `rgb(${g},${g},${g})`;
        el.title = `Reference ${(bases[i] * 100).toFixed(1)}% grey → ${Math.round((g / 255) * 100)}% on this setting`;
      });
    }

    function syncDisplay(): void {
      const b = brightness.get();
      slider.value = String(brightnessToPercent(b));
      pct.textContent = `${slider.value}%`;
      resetBtn.disabled = brightnessToPercent(b) === 100;
      paintSwatches(b);
    }

    slider.addEventListener('input', () => {
      brightness.set(percentToBrightness(Number(slider.value)));
      syncDisplay();
    });
    syncDisplay();
    return h(
      'div',
      {},
      // Called "Display" until #45: a tester in a bright room went looking for
      // gamma and never guessed this was it. Say what it is, when to reach
      // for it, and how to set it, in that order.
      h('h3', { style: 'margin-top:10px', text: 'Brightness (gamma)' }),
      h('p', {
        class: 'dim small',
        text: "Can't make out the dark corners, or playing in a bright room? Turn it up. If the darkness looks washed-out grey, turn it down.",
      }),
      h('div', { class: 'audio-row' }, resetBtn, slider, pct),
      strip,
      h('p', {
        class: 'dim small',
        text: 'To set it: drag until the left square is only just visible and the middle one is clear. It changes the picture only: you see no further, and fights play the same. Saved on this device.',
      }),
    );
  }

  /**
   * Touch controls, on touch screens only: what a sideways swipe does, and the
   * two extra ways to do the other thing (edge buttons, tilt). Stored on the
   * device like brightness — how you hold a phone is not part of a save.
   */
  function controlsBox(): HTMLElement {
    const row = h('div', {});
    function choice(label: string, on: boolean, pick: () => void): HTMLButtonElement {
      return btn(label, () => {
        audio.play('ui');
        pick();
      }, on ? 'small primary' : 'small');
    }
    function paint(): void {
      const p = touchPrefs.get();
      const other = p.padSwipe === 'turn' ? 'strafe' : 'turn';
      const set = (patch: Partial<TouchPrefs>) => {
        touchPrefs.set(patch);
        paint();
      };
      row.replaceChildren(
        h('div', { class: 'diff-row' },
          h('span', { class: 'small', text: 'Swipe ← →' }),
          choice('Turn', p.padSwipe === 'turn', () => set({ padSwipe: 'turn' })),
          choice('Strafe', p.padSwipe === 'strafe', () => set({ padSwipe: 'strafe' })),
        ),
        h('div', { class: 'diff-row' },
          h('span', { class: 'small', text: `Edge buttons (${other})` }),
          choice('On', p.strafeButtons, () => set({ strafeButtons: true })),
          choice('Off', !p.strafeButtons, () => set({ strafeButtons: false })),
        ),
        h('div', { class: 'diff-row' },
          h('span', { class: 'small', text: `Tilt phone (${other})` }),
          choice('On', p.tilt, () => {
            // Ask inside this tap: iOS shows its prompt only from a user gesture.
            void requestTilt().then((ok) => {
              if (ok) set({ tilt: true });
              else ctx.toast('No motion sensor, or permission was refused.', '#ff9070');
            });
          }),
          choice('Off', !p.tilt, () => set({ tilt: false })),
        ),
        ...(p.tilt ? [h('div', { class: 'diff-row' },
          h('span', { class: 'small', text: 'Tilt needed' }),
          ...(['low', 'medium', 'high'] as const).map((k) => {
            const b = choice(`${TILT_THRESHOLDS[k].on}°`, p.tiltSensitivity === k, () => set({ tiltSensitivity: k }));
            b.title = { low: 'A big lean', medium: 'A moderate lean', high: 'A slight lean' }[k];
            return b;
          }),
        ), tiltLive()] : []),
      );
    }
    /**
     * What the sensor reads right now, relative to level (your grip when
     * play last resumed). If tilt ever moves you on its own, this says
     * whether the phone thinks it is rolled, and which way the screen is.
     */
    function tiltLive(): HTMLElement {
      const el = h('div', { class: 'dim small tilt-live' });
      let shown = false;
      const tick = () => {
        // Stop once the panel has been shown and then closed or redrawn.
        if (!el.isConnected) {
          if (shown) clearInterval(timer);
          return;
        }
        shown = true;
        const r = tiltReading;
        if (!r.seen) {
          el.textContent = 'Tilt: no reading yet. Move the phone a little.';
          return;
        }
        const need = TILT_THRESHOLDS[touchPrefs.get().tiltSensitivity].on;
        const deg = Math.round(Math.abs(r.roll));
        const side = deg === 0 ? 'level' : `${deg}° ${r.roll > 0 ? 'right' : 'left'}`;
        el.textContent = `Tilt now: ${side} (moves you at ${need}°) · screen ${r.angle}° · level set at ${Math.round(r.neutral)}°`;
      };
      const timer = window.setInterval(tick, 200);
      return el;
    }
    paint();
    return h(
      'div',
      { class: 'touch-prefs' },
      h('h3', { style: 'margin-top:10px', text: 'Touch controls' }),
      row,
      h('p', {
        class: 'dim small',
        text: 'Left half of the view: tap to parry, hold to block, drag to walk. Right half: tap to swing. While walking, swipe sideways with your other thumb to strafe. Whatever a sideways swipe does, the edge buttons and tilt do the other. Stored on this device.',
      }),
    );
  }

  /** Flick to turn, for a mouse. Stored on the device like the touch controls. */
  function mouseBox(): HTMLElement {
    const rows = h('div', {});
    const choice = (label: string, on: boolean, patch: Partial<MousePrefs>): HTMLButtonElement => btn(label, () => {
      audio.play('ui');
      setMousePrefs(patch);
      paint();
    }, on ? 'small primary' : 'small');
    function paint(): void {
      const p = mousePrefs();
      rows.replaceChildren(
        h('div', { class: 'diff-row' }, h('span', { class: 'small', text: 'Flick to turn' }), choice('On', p.flick, { flick: true }), choice('Off', !p.flick, { flick: false })),
        ...(p.flick ? [h('div', { class: 'diff-row' }, h('span', { class: 'small', text: 'Flick needed' }),
          choice('Long', p.sensitivity === 'low', { sensitivity: 'low' }), choice('Medium', p.sensitivity === 'medium', { sensitivity: 'medium' }), choice('Short', p.sensitivity === 'high', { sensitivity: 'high' }))] : []),
      );
    }
    paint();
    return h('div', { class: 'touch-prefs' }, h('h3', { style: 'margin-top:10px', text: 'Mouse' }), rows,
      h('p', { class: 'dim small', text: 'In the dungeon, flick the mouse left or right to turn that way. The game takes the mouse when you click the view or press a movement key; Esc gives it back. The turn keys always work. Stored on this device.' }));
  }

  const modal = h(
    'div',
    { class: 'modal frame gold settings-modal' },
    h(
      'div',
      { class: 'row' },
      h('h2', { class: 'grow', text: 'Settings' }),
      // In the header, not at the foot of a panel that scrolls on a phone.
      ...(ctx.mainMenu ? [mainMenuButton(ctx.mainMenu)] : []),
      btn('Close', () => closeSettings(), 'small'),
    ),
    ...(showDifficulty ? [difficultyBox] : []),
    audioBox(),
    displayBox(),
    isTouchMode() ? controlsBox() : mouseBox(),
    h('h3', { style: 'margin-top:10px', text: 'Cloud saves' }),
    h('p', { class: 'dim small', text: 'Optional. Signed out, the game plays exactly as it always has.' }),
    accountBox,
    ...(ctx.report ? [h('h3', { style: 'margin-top:10px', text: 'Something wrong?' }), h('div', { class: 'audio-row' }, btn('Report a bug', () => showReport(), 'small'), h('span', { class: 'dim small', text: 'Opens a GitHub issue with where you are and a screenshot.' }))] : []),
  );
  // The report swaps in over the settings rather than opening a modal of its
  // own: "settings is open" is what pauses the dungeon and keeps typed keys
  // away from it, so staying inside this wrap keeps both for free.
  const settingsPage = [...modal.childNodes];
  function showReport(): void {
    if (!ctx.report) return;
    audio.play('ui');
    modal.replaceChildren(bugReportPanel({ ...ctx.report, toast: ctx.toast, back: () => modal.replaceChildren(...settingsPage) }));
    modal.querySelector('textarea')?.focus();
  }
  // The account panel is one persistent element shared with the title screen:
  // appending it here moves it, it does not copy it, so its sign-in state and
  // any half-typed code survive the trip.
  const acc = ctx.account();
  if (acc) accountBox.append(acc);
  wrap.append(modal);
  mountOverlay(wrap, closeSettings, ctx.onClose);
  if (showDifficulty) renderDifficulty();
}

function mainMenuButton(m: NonNullable<SettingsCtx['mainMenu']>): HTMLButtonElement {
  const b = btn('Main menu', () => {
    closeSettings();
    m.go();
  }, 'small');
  b.title = m.note;
  return b;
}

export function closeSettings(): void {
  closeOverlays('.settings-wrap');
}
