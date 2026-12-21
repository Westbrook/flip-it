# flip-it

Zero-dependency TypeScript library for one-handed mobile web interaction using device motion sensors, thumb-clutching, and Split Hybrid DOM `CustomEvent`s — no voice input or second hand required.

**Live Demo:** [https://westbrook.github.io/flip-it/](https://westbrook.github.io/flip-it/)

## Install

```bash
npm install flip-it
```

## Entrypoints

| Entrypoint         | Purpose                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `flip-it`          | Full browser controller, DOM navigator, capability helpers, and gesture DSP                  |
| `flip-it/headless` | Zero-DOM DSP gesture recognizer (`createGestureRecognizer`), sensor source, and capabilities |
| `flip-it/testing`  | Deterministic `createVirtualSensorSource` for unit and integration tests                     |

## Quick Start

Check capabilities and request sensor permission inside an explicit user gesture (required on iOS Safari), then start the controller:

```ts
import { createFlipIt, detectCapabilities } from 'flip-it';

const caps = detectCapabilities();

const controller = createFlipIt({
  clutch: { mode: 'optional' },
  navigator: { mode: 'cycle', focusStrategy: 'attribute' },
});

enableButton.addEventListener('click', async () => {
  if (!caps.isSecureContext) {
    console.warn('Motion sensors require HTTPS.');
    return;
  }

  const perm = await controller.requestPermission();
  if (!perm.ok) {
    console.error(perm.error.code, perm.error.message);
    return;
  }

  const started = await controller.start();
  if (!started.ok) {
    console.error(started.error.code, started.error.message);
  }
});
```

## Split Hybrid Event Architecture

`flip-it` splits events by scope so global telemetry stays centralized while interactive components can intercept commands locally across Shadow DOM boundaries:

- **Global lifecycle & telemetry events** (dispatched on the controller and `options.eventTarget`, non-bubbling):
  - `flip-gesture` (`CustomEvent<FlipGestureEvent>`)
  - `flip-statechange` (`CustomEvent<FlipState>`)
  - `flip-recalibrate` (`CustomEvent<FlipRecalibrateDetail>` — `'manual' | 'auto' | 'clutch'`)
  - `flip-error` (`CustomEvent<FlipError>`)
- **Bubbling, `composed` DOM interaction events** (dispatched from the active target/root with `bubbles: true`, `composed: true`):
  - `flip-command` (`CustomEvent<FlipCommandDetail>`) — cancelable via `event.preventDefault()`
  - `flip-activate` (`CustomEvent<FlipActivateDetail>`) — cancelable before synthetic activation
  - `flip-targetchange` (`CustomEvent<FlipTargetChangeDetail>`)

## Ongoing Auto-Recalibration & Overlay Exclusion

To avoid getting stranded off-center as your grip shifts, `flip-it` continuously recaptures the neutral gravity baseline using a two-tier debounced tracker:

- `autoRecalibrateDelayMs` (default `1200`; `0` disables): continuous stillness window before snapping baseline to the settled angle and emitting `flip-recalibrate` (`reason: 'auto'`).
- `autoRecalibrateVelocityDegPerSec` (default `18`): max angular rate considered settled (tolerates handheld tremor).
- `autoRecalibrateRadiusDeg` (default `4`): max gravity cone drift allowed within the stillness window.
- `autoRecalibrateWhileClutched` (default `false`): pauses auto-recalibration during an active thumb-clutch hold.

Add `data-flip-ignore` to floating HUDs, debug drawers, or pinned toasts so DOM scanning and top-layer modal detection skip them completely.

## Screen Wake Lock (Activity-Debounced)

To keep the screen awake during hands-free navigation (similar to touch input), `flip-it` progressively requests a Screen Wake Lock on discrete gestures, commands, clutch engagement, and active tilt navigation, then releases it after an idle debounce window:

- `wakeLock` (default `true`, or `{ enabled: true, timeoutMs: 30000 }`): pass `false` to disable.
- `controller.getState().wakeLockActive`: reports whether a lock is currently held.
- `detectCapabilities().hasWakeLock`: checks `navigator.wakeLock.request` availability.
- Releases automatically on inactivity, `pause()`, `stop()`, `destroy()`, errors, or when the page becomes hidden.

## Adaptive Noise Floor & Guided Calibration

To adapt flip sensitivity to real handheld tremor and each user's natural wrist range without letting thresholds run away:

- **Ambient noise floor (`adaptiveNoiseFloor`, default `false` in headless DSP):** Pass `{ gestures: { adaptiveNoiseFloor: true, adaptiveNoiseMargin: 2.2 } }` to track a rolling p90 window of non-flip angular motion and smoothly lift the effective velocity/angle floor within hard safety clamps (`adaptiveNoiseMaxVelocityBoostDegPerSec: 70`, `adaptiveNoiseMaxAngleBoostDeg: 8`). Live values are exposed on `controller.getState().ambientNoise` and `recognizer.getAmbientNoiseState?.()`.
- **Guided calibration (`createCalibrationSession` / `computeCalibrationResult`):** Captures a short sequence of comfortable light flips (default `3`) and deliberate deep flips (default `2`) using a permissive recognizer, then derives clamped `flipVelocityDegPerSec`, `flipMaxVelocityDegPerSec`, `flipMinAngleDeg`, `flipMaxAngleDeg`, and a `drawerMagnitudeThreshold` with a `'good' | 'narrow'` separation rating.

## Scalar Flip Data

Discrete flip events expose physical stroke telemetry (`magnitude`, `angleDeg`, `peakVelocityDegPerSec`, `durationMs`), allowing consumers to distinguish gentle flicks from assertive ones:

```ts
controller.addEventListener('flip-gesture', (event) => {
  const gesture = event.detail;
  if (
    gesture.kind !== 'discrete' ||
    gesture.type === 'back-tap' ||
    gesture.type === 'double-back-tap'
  ) {
    return;
  }

  const { type, magnitude, angleDeg, peakVelocityDegPerSec, durationMs } = gesture;

  if (magnitude >= 0.75 || angleDeg >= 38) {
    // Large, assertive flick -> jump an entire section or fast-scrub
    console.log(`${type} (large): ${Math.round(peakVelocityDegPerSec)} deg/s in ${durationMs}ms`);
  } else {
    // Small, controlled flick -> single-step navigation
    console.log(`${type} (small): mag=${magnitude.toFixed(2)}, angle=${angleDeg.toFixed(1)}deg`);
  }
});
```

## Shadow DOM Local Interception

Because `flip-command` bubbles with `composed: true`, custom elements and Shadow DOM widgets can intercept commands before `flip-it`'s default DOM navigator acts on them:

```ts
class CarouselElement extends HTMLElement {
  connectedCallback() {
    this.shadowRoot?.addEventListener('flip-command', (event) => {
      if (event.detail.command === 'next') {
        event.preventDefault();
        this.advanceSlide();
      } else if (event.detail.command === 'prev') {
        event.preventDefault();
        this.previousSlide();
      }
    });
  }
}
```

## Optional Pattern: Looping Native `<select>` on `activate`

Because synthetic `click()` calls from sensor events cannot open native mobile `<select>` pickers without trusted touch activation, apps can intercept `flip-activate` and cycle options in a loop:

```ts
document.body.addEventListener('flip-activate', (event) => {
  const el = event.detail.target.element;
  if (!(el instanceof HTMLSelectElement) || el.options.length === 0) {
    return;
  }
  event.preventDefault();
  for (let offset = 1; offset <= el.options.length; offset++) {
    const idx = (el.selectedIndex + offset) % el.options.length;
    if (!el.options[idx]?.disabled) {
      el.selectedIndex = idx;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      break;
    }
  }
});
```

To opt out of the default outbound-and-return flick requirement (for example, when testing single-stroke flicks), set `gestures: { requireReturn: false }`. By default, `requireReturn` is `true` with `returnWindowMs: 360`.

## Keeping Focus Visible (Top & Bottom Scroll Margins)

When stepping focus automatically across a page that has a sticky header or a bottom-pinned toast/drawer, reserve both top and bottom scroll insets so the highlighted target never slides behind fixed chrome:

```css
:root {
  --scroll-inset-top: 72px;
  --scroll-inset-bottom: 24px; /* Update dynamically when a toast/dock is visible */
}

html {
  scroll-padding-top: var(--scroll-inset-top);
  scroll-padding-bottom: var(--scroll-inset-bottom);
}

[data-flip-active="true"],
[data-flip-active-within="true"] {
  scroll-margin-top: var(--scroll-inset-top);
  scroll-margin-bottom: var(--scroll-inset-bottom);
}
```

When scrolling a target inside Shadow DOM, walk `getShadowHost()` to its outermost light-DOM host before calling `scrollIntoView({ block: 'nearest', inline: 'nearest' })` so the browser scrolls the enclosing element cleanly, and keep `--scroll-inset-bottom` synced with any pinned toast or bottom bar via `ResizeObserver`.

## Headless DSP (`flip-it/headless`)

Use the pure DSP recognizer without any DOM dependencies (Web Workers, Canvas/WebGL scenes, or custom runtimes):

```ts
import { createGestureRecognizer } from 'flip-it/headless';

const recognizer = createGestureRecognizer({
  flipVelocityDegPerSec: 80,
  flipMinAngleDeg: 10,
  backTapImpulseMps2: 5.5,
});

const events = recognizer.pushMotion({
  acceleration: { x: 0, y: 0, z: 0 },
  accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
  rotationRate: { alpha: 0, beta: 210, gamma: 0 },
  intervalMs: 16,
  timestamp: 1000,
});
```

## Testing (`flip-it/testing`)

Simulate realistic multi-frame W3C sensor bursts in Node or browser test runners with `createVirtualSensorSource`:

```ts
import { createFlipIt } from 'flip-it';
import { createVirtualSensorSource } from 'flip-it/testing';

const source = createVirtualSensorSource();
const controller = createFlipIt({ source, navigator: { mode: 'headless' } });

await controller.start();

source.emitClutch({ active: true });
source.simulateGesture('flip-right', { magnitude: 0.8 });
source.simulateGesture('double-back-tap', { doubleTapDelayMs: 180 });
```
