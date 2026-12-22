import '@en-reve/elements/define/accordion.js';
import '@en-reve/elements/define/accordion-item.js';
import '@en-reve/elements/define/badge.js';
import '@en-reve/elements/define/button.js';
import '@en-reve/elements/define/dialog.js';
import '@en-reve/elements/define/drawer.js';
import '@en-reve/elements/define/popover.js';
import '@en-reve/elements/define/progress-bar.js';
import '@en-reve/elements/define/segmented-control.js';
import '@en-reve/elements/define/segmented-item.js';
import '@en-reve/elements/define/select.js';
import '@en-reve/elements/define/select-option.js';
import '@en-reve/elements/define/slider.js';
import '@en-reve/elements/define/switch.js';
import '@en-reve/elements/define/toggle-button.js';
import '@en-reve/elements/define/toolbar.js';

import {
  type CalibrationProgress,
  type CalibrationSession,
  type ClutchMode,
  type ClutchSample,
  createBrowserSensorSource,
  createCalibrationSession,
  createFlipIt,
  type DiscreteGestureType,
  detectCapabilities,
  type FlipController,
  type FlipDirectionGestureEvent,
  getShadowHost,
  type MotionSample,
  type NavigationMode,
  type SensorSource,
  type SensorSourceHandlers,
} from '../src/index.js';
import { createVirtualSensorSource } from '../src/testing.js';

type EnBadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
type EnBadgeEl = HTMLElement & { variant: EnBadgeVariant };
type EnProgressBarEl = HTMLElement & { value: number; max: number };
type EnSelectEl = HTMLElement & { value: string };
type EnSliderEl = HTMLElement & { value: number };
type EnSwitchEl = HTMLElement & { checked: boolean };
type EnToggleButtonEl = HTMLElement & { pressed: boolean | 'mixed'; variant?: string };
type EnAccordionItemEl = HTMLElement & { open: boolean; headingLevel: number };
type EnOverlayEl = HTMLElement & {
  open: boolean;
  hide?: (reason?: string) => string;
  updateComplete?: Promise<unknown>;
};
type EnChangeDetail<T> = { previous: T; proposed: T; reason: string };
type PinnedDockEl = HTMLElement & { showPopover?: () => void; hidePopover?: () => void };

/**
 * Custom Web Component inside an open Shadow DOM that composes En Reve's
 * `<en-slider>` and `<en-badge>` to demonstrate mode-toggled local interception
 * of bubbling, composed `flip-command` and `flip-activate` events.
 */
class FlipSliderElement extends HTMLElement {
  private value = Number(this.getAttribute('value') ?? 50);
  private scrubbing = false;
  private readonly rangeEl: EnSliderEl;
  private readonly hintEl: HTMLElement;
  private readonly modeEl: EnBadgeEl;

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          display: block;
        }
        .wrap {
          background: var(--en-color-surface-subtle, #f3f5f9);
          border: 1px solid var(--en-color-line, #d5dbe8);
          border-radius: 0;
          padding: 16px 18px;
          transition:
            border-color 180ms cubic-bezier(0.23, 1, 0.32, 1),
            background-color 180ms cubic-bezier(0.23, 1, 0.32, 1);
        }
        .head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          margin-bottom: 8px;
        }
        .title {
          font-size: 0.875rem;
          font-weight: 600;
          color: var(--en-color-text, #0b1020);
        }
        en-badge {
          font-family: var(--en-font-data-family, monospace);
          font-weight: 500;
          --en-badge-radius: 0px;
        }
        en-slider {
          display: block;
          --en-control-radius: 0px;
        }
        en-slider[data-flip-active-within="true"] {
          outline: 2px solid var(--en-color-focus, #1d4ed8);
          outline-offset: 4px;
        }
        en-slider[data-flip-active-within="true"][data-scrubbing="true"] {
          outline-color: var(--en-color-action, #1d4ed8);
        }
        small {
          display: block;
          color: var(--en-color-text-muted, #475569);
          font-size: 0.75rem;
          margin-top: 8px;
        }
        @media (prefers-reduced-motion: reduce) {
          .wrap {
            transition: none;
          }
        }
      </style>
      <div class="wrap">
        <div class="head">
          <span class="title">Volume</span>
          <en-badge id="mode" variant="neutral" size="small">Navigate</en-badge>
        </div>
        <en-slider id="range" label="Volume (%)" min="0" max="100" step="1" value="${this.value}" show-value></en-slider>
        <small id="hint">Activate to toggle scrub mode.</small>
      </div>
    `;
    const range = shadow.getElementById('range') as EnSliderEl | null;
    const hint = shadow.getElementById('hint');
    const mode = shadow.getElementById('mode') as EnBadgeEl | null;
    if (!range || !hint || !mode) {
      throw new Error('Failed to initialize FlipSliderElement');
    }
    this.rangeEl = range;
    this.hintEl = hint;
    this.modeEl = mode;

    this.rangeEl.addEventListener('en-change', (event) => {
      if (event.defaultPrevented) return;
      const detail = (event as CustomEvent<EnChangeDetail<number>>).detail;
      const next =
        typeof detail?.proposed === 'number' ? detail.proposed : Number(this.rangeEl.value);
      this.setValue(next, false);
    });

    this.rangeEl.addEventListener('flip-activate', (event) => {
      event.preventDefault();
      this.setScrubbing(!this.scrubbing);
    });

    this.rangeEl.addEventListener('flip-command', (event) => {
      if (!this.scrubbing) return;
      const { command, sourceGesture } = event.detail;
      if (command === 'dismiss') {
        event.preventDefault();
        this.setScrubbing(false);
        return;
      }
      if (command !== 'next' && command !== 'prev') return;
      event.preventDefault();
      const mag =
        sourceGesture?.kind === 'discrete' && 'magnitude' in sourceGesture
          ? sourceGesture.magnitude
          : 0.4;
      const step = Math.max(2, Math.round(mag * 30));
      const delta = command === 'next' ? step : -step;
      this.setValue(this.value + delta, true);
      this.hintEl.textContent = `Scrubbed ${delta > 0 ? '+' : ''}${delta}% (${Math.round(mag * 100)}%). Activate or flip ↑ to exit.`;
    });

    const observer = new MutationObserver(() => {
      if (this.scrubbing && this.rangeEl.getAttribute('data-flip-active-within') !== 'true') {
        this.setScrubbing(false);
      }
    });
    observer.observe(this.rangeEl, {
      attributes: true,
      attributeFilter: ['data-flip-active-within'],
    });
  }

  private setScrubbing(next: boolean): void {
    this.scrubbing = next;
    this.rangeEl.dataset.scrubbing = String(next);
    this.modeEl.variant = next ? 'accent' : 'neutral';
    this.modeEl.textContent = next ? 'Scrubbing' : 'Navigate';
    this.hintEl.textContent = next
      ? 'Flip ←/→ to adjust. Activate or flip ↑ to exit.'
      : 'Activate to toggle scrub mode.';
  }

  private setValue(next: number, writeElement: boolean): void {
    this.value = Math.max(0, Math.min(100, next));
    if (writeElement) {
      this.rangeEl.value = this.value;
    }
  }
}

if (!customElements.get('flip-slider')) {
  customElements.define('flip-slider', FlipSliderElement);
}

type PinMode = 'off' | 'toast' | 'drawer';
type LogKind = 'gesture' | 'command' | 'activate' | 'target' | 'recal' | 'error' | 'info';
type OutcomeStatus = 'ok' | 'fail' | 'warn' | 'info';

interface LogEntry {
  readonly id: number;
  readonly time: string;
  readonly kind: LogKind;
  readonly type: string;
  readonly summary: string;
  readonly expectedShort: string;
  readonly expectedDetail: string;
  readonly outcomeStatus: OutcomeStatus;
  readonly raw: Record<string, unknown>;
}

interface TuningState {
  flipVelocityDegPerSec: number;
  flipMaxVelocityDegPerSec: number;
  flipMinAngleDeg: number;
  flipMaxAngleDeg: number;
  peakCaptureWindowMs: number;
  flipCooldownMs: number;
  requireReturn: boolean;
  returnWindowMs: number;
  axisDominanceRatio: number;
  adaptiveNoiseFloor: boolean;
  adaptiveNoiseMargin: number;
  backTapImpulseMps2: number;
  backTapMaxImpulseMps2: number;
  backTapMaxRotationDegPerSec: number;
  doubleTapWindowMs: number;
  tiltDeadzoneDeg: number;
  tiltMaxAngleDeg: number;
  autoRecalibrateDelayMs: number;
  autoRecalibrateVelocityDegPerSec: number;
  autoRecalibrateRadiusDeg: number;
  autoRecalibrateWhileClutched: boolean;
  holdDelayMs: number;
  scrollStepPx: number;
  watchdogTimeoutMs: number;
  focusStrategy: 'attribute' | 'native-focus';
  viewportOnly: boolean;
  tiltScroll: boolean;
  haptics: boolean;
  pauseOnHidden: boolean;
  wakeLock: boolean;
  wakeLockTimeoutMs: number;
  dispatchDomEvents: boolean;
  preferGenericSensors: boolean;
  drawerMagnitudeThreshold: number;
  scrollIntoView: boolean;
}

const CALIBRATION_STORAGE_KEY = 'flip-it-calibration-v1';

const DEFAULT_TUNING: TuningState = {
  flipVelocityDegPerSec: 80,
  flipMaxVelocityDegPerSec: 370,
  flipMinAngleDeg: 10,
  flipMaxAngleDeg: 58,
  peakCaptureWindowMs: 160,
  flipCooldownMs: 320,
  requireReturn: true,
  returnWindowMs: 360,
  axisDominanceRatio: 1.3,
  adaptiveNoiseFloor: true,
  adaptiveNoiseMargin: 2.2,
  backTapImpulseMps2: 5.5,
  backTapMaxImpulseMps2: 15,
  backTapMaxRotationDegPerSec: 45,
  doubleTapWindowMs: 380,
  tiltDeadzoneDeg: 6,
  tiltMaxAngleDeg: 28,
  autoRecalibrateDelayMs: 1200,
  autoRecalibrateVelocityDegPerSec: 18,
  autoRecalibrateRadiusDeg: 4,
  autoRecalibrateWhileClutched: false,
  holdDelayMs: 140,
  scrollStepPx: 240,
  watchdogTimeoutMs: 1500,
  focusStrategy: 'attribute',
  viewportOnly: false,
  tiltScroll: false,
  haptics: true,
  pauseOnHidden: true,
  wakeLock: true,
  wakeLockTimeoutMs: 30_000,
  dispatchDomEvents: true,
  preferGenericSensors: false,
  drawerMagnitudeThreshold: 0.88,
  scrollIntoView: true,
};

const SLIDER_KEYS: Array<keyof TuningState> = [
  'flipVelocityDegPerSec',
  'flipMaxVelocityDegPerSec',
  'flipMinAngleDeg',
  'flipMaxAngleDeg',
  'peakCaptureWindowMs',
  'flipCooldownMs',
  'returnWindowMs',
  'axisDominanceRatio',
  'adaptiveNoiseMargin',
  'backTapImpulseMps2',
  'backTapMaxImpulseMps2',
  'backTapMaxRotationDegPerSec',
  'doubleTapWindowMs',
  'tiltDeadzoneDeg',
  'tiltMaxAngleDeg',
  'autoRecalibrateDelayMs',
  'autoRecalibrateVelocityDegPerSec',
  'autoRecalibrateRadiusDeg',
  'holdDelayMs',
  'scrollStepPx',
  'watchdogTimeoutMs',
  'wakeLockTimeoutMs',
  'drawerMagnitudeThreshold',
];

const SWITCH_KEYS: Array<keyof TuningState> = [
  'requireReturn',
  'adaptiveNoiseFloor',
  'autoRecalibrateWhileClutched',
  'viewportOnly',
  'tiltScroll',
  'haptics',
  'pauseOnHidden',
  'wakeLock',
  'dispatchDomEvents',
  'preferGenericSensors',
  'scrollIntoView',
];

const statusLine = document.getElementById('status-line');
const siteHeader = document.querySelector<HTMLElement>('.site-header');
const themeToggleBtn = document.getElementById('theme-toggle-btn') as EnToggleButtonEl | null;
const badgeSecure = document.getElementById('badge-secure') as EnBadgeEl | null;
const badgeMotion = document.getElementById('badge-motion') as EnBadgeEl | null;
const badgePerm = document.getElementById('badge-perm') as EnBadgeEl | null;
const badgeWakeLock = document.getElementById('badge-wakelock') as EnBadgeEl | null;
const capabilityNotice = document.getElementById('capability-notice');
const motionFab = document.getElementById('motion-fab') as EnToggleButtonEl | null;
const motionFabLabel = document.getElementById('motion-fab-label');
const recalibrateBtn = document.getElementById('recalibrate-btn');
const calibrateBtn = document.getElementById('calibrate-btn');
const sourceToggleBtn = document.getElementById('source-toggle-btn');
const modeSelect = document.getElementById('mode-select') as EnSelectEl | null;
const clutchSelect = document.getElementById('clutch-select') as EnSelectEl | null;
const focusStrategySelect = document.getElementById('tune-focusStrategy') as EnSelectEl | null;
const drawerThresholdNote = document.getElementById('drawer-threshold-note');
const resetTuningBtn = document.getElementById('reset-tuning-btn');
const tiltDot = document.getElementById('tilt-dot');
const mGesture = document.getElementById('m-gesture');
const mMag = document.getElementById('m-mag');
const mAngle = document.getElementById('m-angle');
const mVel = document.getElementById('m-vel');
const mDur = document.getElementById('m-dur');
const mRawRot = document.getElementById('m-raw-rot');
const mRawGrav = document.getElementById('m-raw-grav');
const mRawDt = document.getElementById('m-raw-dt');
const mNoise = document.getElementById('m-noise');
const barMag = document.getElementById('bar-mag') as EnProgressBarEl | null;
const barAngle = document.getElementById('bar-angle') as EnProgressBarEl | null;
const barVel = document.getElementById('bar-vel') as EnProgressBarEl | null;
const badgeStatus = document.getElementById('badge-status') as EnBadgeEl | null;
const badgeClutch = document.getElementById('badge-clutch') as EnBadgeEl | null;
const badgeHand = document.getElementById('badge-hand') as EnBadgeEl | null;
const badgeGyro = document.getElementById('badge-gyro') as EnBadgeEl | null;
const badgeRecal = document.getElementById('badge-recal') as EnBadgeEl | null;
const badgeTarget = document.getElementById('badge-target') as EnBadgeEl | null;
const badgeLayer = document.getElementById('badge-layer') as EnBadgeEl | null;
const logEl = document.getElementById('event-log');
const clearLogBtn = document.getElementById('clear-log-btn');
const pinModeSelect = document.getElementById('pin-mode-select') as EnSelectEl | null;
const pinnedDock = document.getElementById('pinned-dock') as PinnedDockEl | null;
const pinnedBarTitle = document.getElementById('pinned-bar-title');
const pinnedModeSelect = document.getElementById('pinned-mode-select') as EnSelectEl | null;
const pinnedClearBtn = document.getElementById('pinned-clear-btn');
const pinnedContent = document.getElementById('pinned-content');
const simClutchBtn = document.getElementById('sim-clutch-btn') as EnToggleButtonEl | null;
const simNoiseBtn = document.getElementById('sim-noise-btn') as EnToggleButtonEl | null;
const openDialogBtn = document.getElementById('open-dialog-btn');
const demoDialog = document.getElementById('demo-dialog') as EnOverlayEl | null;
const calibrationDialog = document.getElementById('calibration-dialog') as EnOverlayEl | null;
const calPhaseBadge = document.getElementById('cal-phase-badge') as EnBadgeEl | null;
const calCountNote = document.getElementById('cal-count-note');
const calProgress = document.getElementById('cal-progress') as EnProgressBarEl | null;
const calInstruction = document.getElementById('cal-instruction');
const calSamples = document.getElementById('cal-samples');
const calSummary = document.getElementById('cal-summary');
const calResFloor = document.getElementById('cal-res-floor');
const calResCeil = document.getElementById('cal-res-ceil');
const calResDrawer = document.getElementById('cal-res-drawer');
const calResQuality = document.getElementById('cal-res-quality') as EnBadgeEl | null;
const calSimBtn = document.getElementById('cal-sim-btn');
const calRestartBtn = document.getElementById('cal-restart-btn');
const calCancelBtn = document.getElementById('cal-cancel-btn');
const calApplyBtn = document.getElementById('cal-apply-btn') as
  | (HTMLElement & { disabled: boolean })
  | null;
const demoPopover = document.getElementById('demo-popover') as EnOverlayEl | null;
const popoverDismissBtn = document.getElementById('popover-dismiss-btn');
const dialogCloseBtn = document.getElementById('dialog-close-btn');
const dialogActionBtn = document.getElementById('dialog-action-btn');
const dialogLiveStatus = document.getElementById('dialog-live-status');
const popoverLiveStatus = document.getElementById('popover-live-status');

type DirectionKey = 'flip-left' | 'flip-right' | 'flip-up' | 'flip-down';
type OverlayKind = 'drawer' | 'dialog' | 'popover';

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
const overlayAnims = new WeakMap<HTMLElement, Animation>();
let dockAnim: Animation | null = null;
const pulseTimers = new Map<string, ReturnType<typeof setTimeout>>();

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function getOverlaySurface(overlay: EnOverlayEl): HTMLElement | null {
  return overlay.shadowRoot?.querySelector<HTMLElement>('[part="surface"]') ?? null;
}

function getDrawerOffscreenTransform(drawer: HTMLElement): string {
  const placement = drawer.getAttribute('placement') ?? 'right';
  if (placement === 'left') return 'translate3d(-100%, 0, 0)';
  if (placement === 'right') return 'translate3d(100%, 0, 0)';
  if (placement === 'top') return 'translate3d(0, -100%, 0)';
  return 'translate3d(0, 100%, 0)';
}

function animateOverlayIn(overlay: EnOverlayEl | null, kind: OverlayKind): void {
  if (!overlay || prefersReducedMotion()) return;
  const run = () => {
    const surface = getOverlaySurface(overlay);
    if (!surface || typeof surface.animate !== 'function' || !overlay.open) return;
    overlayAnims.get(overlay)?.cancel();
    const keyframes =
      kind === 'drawer'
        ? [
            { transform: getDrawerOffscreenTransform(overlay) },
            { transform: 'translate3d(0, 0, 0)' },
          ]
        : kind === 'dialog'
          ? [
              { transform: 'translate3d(0, 16px, 0) scale(0.96)', opacity: 0 },
              { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
            ]
          : [
              { transform: 'translate3d(0, -6px, 0) scale(0.96)', opacity: 0 },
              { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
            ];
    const anim = surface.animate(keyframes, {
      duration: kind === 'drawer' ? 380 : kind === 'dialog' ? 300 : 200,
      easing: kind === 'popover' ? EASE_OUT : EASE_DRAWER,
    });
    overlayAnims.set(overlay, anim);
    void anim.finished.finally(() => {
      if (overlayAnims.get(overlay) === anim) overlayAnims.delete(overlay);
    });
  };
  if (overlay.updateComplete) {
    void overlay.updateComplete.then(() => requestAnimationFrame(run));
  } else {
    requestAnimationFrame(run);
  }
}

function animateOverlayOut(overlay: EnOverlayEl | null, kind: OverlayKind): void {
  if (!overlay) return;
  if (overlay.dataset.closing === 'true') return;
  const surface = getOverlaySurface(overlay);
  const isSurfaceOpen = surface instanceof HTMLDialogElement ? surface.open : overlay.open;
  if (
    !surface ||
    typeof surface.animate !== 'function' ||
    prefersReducedMotion() ||
    !isSurfaceOpen
  ) {
    delete overlay.dataset.closing;
    overlay.open = false;
    void (overlay.updateComplete ?? Promise.resolve()).then(() => {
      controller?.refreshTargets();
      renderState();
    });
    return;
  }
  overlay.dataset.closing = 'true';
  const computed = getComputedStyle(surface);
  const startTransform =
    computed.transform && computed.transform !== 'none'
      ? computed.transform
      : 'translate3d(0, 0, 0)';
  const startOpacity = Number.isFinite(Number(computed.opacity)) ? Number(computed.opacity) : 1;
  overlayAnims.get(overlay)?.cancel();
  const keyframes =
    kind === 'drawer'
      ? [{ transform: startTransform }, { transform: getDrawerOffscreenTransform(overlay) }]
      : kind === 'dialog'
        ? [
            { transform: startTransform, opacity: startOpacity },
            { transform: 'translate3d(0, 12px, 0) scale(0.96)', opacity: 0 },
          ]
        : [
            { transform: startTransform, opacity: startOpacity },
            { transform: 'translate3d(0, -6px, 0) scale(0.96)', opacity: 0 },
          ];
  const anim = surface.animate(keyframes, {
    duration: kind === 'drawer' ? 280 : kind === 'dialog' ? 200 : 140,
    easing: EASE_OUT,
    fill: 'forwards',
  });
  overlayAnims.set(overlay, anim);
  void anim.finished
    .catch(() => {})
    .finally(() => {
      anim.cancel();
      if (overlayAnims.get(overlay) === anim) overlayAnims.delete(overlay);
      delete overlay.dataset.closing;
      overlay.open = false;
      void (overlay.updateComplete ?? Promise.resolve()).then(() => {
        controller?.refreshTargets();
        renderState();
      });
    });
}

function pulseGestureCell(direction: DirectionKey): void {
  if (prefersReducedMotion()) return;
  const cell = document.querySelector<HTMLElement>(`[data-gesture-cell="${direction}"]`);
  if (!cell) return;
  const prev = pulseTimers.get(direction);
  if (prev) clearTimeout(prev);
  cell.dataset.pulse = direction;
  pulseTimers.set(
    direction,
    setTimeout(() => {
      delete cell.dataset.pulse;
      pulseTimers.delete(direction);
    }, 260),
  );
}

let activeClutchSample: ClutchSample | null = null;

function getScrollInsets(): { top: number; bottom: number } {
  let top = Math.ceil(Math.max(0, siteHeader?.getBoundingClientRect().bottom ?? 0)) + 16;
  let bottom = 84;
  if (pinnedDock && !pinnedDock.hidden) {
    const dockRect = pinnedDock.getBoundingClientRect();
    const dockBottom = Math.ceil(Math.max(dockRect.height, window.innerHeight - dockRect.top));
    bottom = Math.max(bottom, dockBottom + 72);
  }
  if (activeClutchSample?.active && window.innerHeight > 0) {
    const vh = window.innerHeight;
    const minBand = Math.min(180, Math.round(vh * 0.35));
    const thumbClearance = Math.min(
      48,
      Math.max(24, Math.sqrt(Math.max(1, activeClutchSample.contactArea)) / 2 + 12),
    );
    const thumbY = Math.max(0, Math.min(vh, activeClutchSample.clientY));
    if (thumbY >= vh / 2) {
      const clutchBottom = Math.ceil(vh - thumbY + thumbClearance);
      bottom = Math.max(bottom, Math.min(clutchBottom, Math.max(0, vh - top - minBand)));
    } else {
      const clutchTop = Math.ceil(thumbY + thumbClearance);
      top = Math.max(top, Math.min(clutchTop, Math.max(0, vh - bottom - minBand)));
    }
  }
  return { top, bottom };
}

function updateDockOffset(): void {
  let offset = 0;
  if (pinnedDock && !pinnedDock.hidden) {
    const dockRect = pinnedDock.getBoundingClientRect();
    offset = Math.ceil(Math.max(dockRect.height, window.innerHeight - dockRect.top));
  }
  document.documentElement.style.setProperty('--dock-offset', `${offset}px`);
}

function syncClutchVisualState(sample: ClutchSample | null): void {
  const nextActive = sample?.active ? sample : null;
  const wasActive = activeClutchSample !== null;
  activeClutchSample = nextActive;
  if (nextActive) {
    document.documentElement.dataset.flipClutched = 'true';
  } else {
    delete document.documentElement.dataset.flipClutched;
  }
  updateScrollInsets();
  if (!wasActive && nextActive) {
    ensureTargetVisible(controller?.getState().activeTarget?.element);
  }
}

function ensureTargetVisible(
  el: HTMLElement | null | undefined,
  behaviorOverride?: ScrollBehavior,
): void {
  if (!tuning.scrollIntoView || !el?.isConnected) return;
  let scrollTarget: HTMLElement = el;
  while (true) {
    const host = getShadowHost(scrollTarget);
    if (host instanceof HTMLElement) {
      scrollTarget = host;
    } else {
      break;
    }
  }
  const behavior: ScrollBehavior = behaviorOverride ?? (prefersReducedMotion() ? 'auto' : 'smooth');
  const inOverlay = scrollTarget.closest('en-dialog, en-drawer, en-popover') !== null;
  if (inOverlay) {
    try {
      scrollTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
    } catch {
      scrollTarget.scrollIntoView();
    }
    return;
  }
  try {
    scrollTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  } catch {
    scrollTarget.scrollIntoView();
  }
  const rect = scrollTarget.getBoundingClientRect();
  const insets = getScrollInsets();
  const bottomLimit = window.innerHeight - insets.bottom;
  if (rect.top < insets.top) {
    window.scrollBy({ top: rect.top - insets.top, behavior });
  } else if (rect.bottom > bottomLimit) {
    window.scrollBy({ top: rect.bottom - bottomLimit, behavior });
  }
}

function updateScrollInsets(): void {
  updateDockOffset();
  const { top, bottom } = getScrollInsets();
  document.documentElement.style.setProperty('--scroll-inset-top', `${top}px`);
  document.documentElement.style.setProperty('--scroll-inset-bottom', `${bottom}px`);
}

if (typeof ResizeObserver !== 'undefined') {
  const insetObserver = new ResizeObserver(() => updateScrollInsets());
  if (siteHeader) insetObserver.observe(siteHeader);
  if (pinnedDock) insetObserver.observe(pinnedDock);
}
updateScrollInsets();

interface EdgeDrawerEntry {
  readonly id: string;
  readonly label: string;
  readonly el: EnOverlayEl | null;
  readonly metaEl: HTMLElement | null;
}

const edgeDrawers: Record<DirectionKey, EdgeDrawerEntry> = {
  'flip-left': {
    id: 'drawer-right',
    label: 'Right Drawer',
    el: document.getElementById('drawer-right') as EnOverlayEl | null,
    metaEl: document.getElementById('drawer-right-meta'),
  },
  'flip-right': {
    id: 'drawer-left',
    label: 'Left Drawer',
    el: document.getElementById('drawer-left') as EnOverlayEl | null,
    metaEl: document.getElementById('drawer-left-meta'),
  },
  'flip-up': {
    id: 'drawer-down',
    label: 'Bottom Drawer',
    el: document.getElementById('drawer-down') as EnOverlayEl | null,
    metaEl: document.getElementById('drawer-down-meta'),
  },
  'flip-down': {
    id: 'drawer-up',
    label: 'Top Drawer',
    el: document.getElementById('drawer-up') as EnOverlayEl | null,
    metaEl: document.getElementById('drawer-up-meta'),
  },
};

function isFlipDirectionGesture(
  gesture: { readonly kind: string; readonly type: string } | null | undefined,
): gesture is FlipDirectionGestureEvent {
  return (
    gesture?.kind === 'discrete' &&
    (gesture.type === 'flip-left' ||
      gesture.type === 'flip-right' ||
      gesture.type === 'flip-up' ||
      gesture.type === 'flip-down')
  );
}

function getActiveOverlayDescription(): string | null {
  if (calibrationDialog?.open) return '<en-dialog #calibration-dialog>';
  if (demoDialog?.open) return '<en-dialog #demo-dialog>';
  if (demoPopover?.open) return '<en-popover #demo-popover>';
  for (const entry of Object.values(edgeDrawers)) {
    if (entry.el?.open) return `<en-drawer #${entry.id}>`;
  }
  return null;
}

function setOverlayLiveStatus(text: string): void {
  if (demoDialog?.open && dialogLiveStatus) {
    dialogLiveStatus.textContent = text;
  }
  if (demoPopover?.open && popoverLiveStatus) {
    popoverLiveStatus.textContent = text;
  }
}

function openEdgeDrawer(direction: DirectionKey, gesture: FlipDirectionGestureEvent): void {
  const entry = edgeDrawers[direction];
  if (!entry.el) return;
  delete entry.el.dataset.closing;
  if (entry.metaEl) {
    entry.metaEl.textContent = `mag=${Math.round(gesture.magnitude * 100)}% · peak=${Math.round(gesture.peakVelocityDegPerSec)}°/s · angle=${gesture.angleDeg.toFixed(1)}° · ${Math.round(gesture.durationMs)} ms`;
  }
  entry.el.open = true;
  animateOverlayIn(entry.el, 'drawer');
  void (entry.el.updateComplete ?? Promise.resolve()).then(() => {
    controller?.refreshTargets();
    raisePinnedDock();
    if (!controller?.getState().activeTarget) {
      controller?.dispatch('next');
    }
    renderState();
  });
}

function setBadge(el: EnBadgeEl | null, text: string, variant: EnBadgeVariant): void {
  if (!el) return;
  el.textContent = text;
  el.variant = variant;
}

// Theme switcher (En Reve en-toggle-button driving paired light/dark appearance)
function syncThemeButtonLabel(): void {
  if (!themeToggleBtn) return;
  const isDark = document.documentElement.getAttribute('data-en-appearance') === 'dark';
  themeToggleBtn.pressed = isDark;
  themeToggleBtn.textContent = isDark ? 'Light' : 'Dark';
}

themeToggleBtn?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<boolean | 'mixed'>>).detail;
  const nextDark = detail?.proposed === true;
  document.documentElement.setAttribute('data-en-appearance', nextDark ? 'dark' : 'light');
  themeToggleBtn.textContent = nextDark ? 'Light' : 'Dark';
});
syncThemeButtonLabel();

const caps = detectCapabilities();
const hasNativeMotion = caps.hasDeviceMotion || caps.hasGenericSensors;
const isDesktopPointer =
  window.matchMedia?.('(pointer: fine)').matches === true &&
  window.matchMedia?.('(pointer: coarse)').matches !== true;

setBadge(
  badgeSecure,
  `https: ${caps.isSecureContext ? 'yes' : 'no'}`,
  caps.isSecureContext ? 'success' : 'danger',
);
setBadge(
  badgeMotion,
  `motion: ${hasNativeMotion ? 'yes' : 'no'}`,
  hasNativeMotion ? 'success' : 'warning',
);
setBadge(
  badgePerm,
  `ios-perm: ${caps.requiresPermissionPrompt ? 'required' : 'no'}`,
  caps.requiresPermissionPrompt ? 'warning' : 'neutral',
);

if (capabilityNotice) {
  if (!caps.isSecureContext) {
    capabilityNotice.hidden = false;
    capabilityNotice.dataset.tone = 'danger';
    capabilityNotice.textContent =
      'Motion sensors require HTTPS. Serve over HTTPS on a phone for native motion, or use the Virtual Simulator below.';
  } else if (!hasNativeMotion) {
    capabilityNotice.hidden = false;
    capabilityNotice.dataset.tone = 'warning';
    capabilityNotice.textContent =
      'This browser does not expose DeviceMotion or Generic Sensor APIs. Use the Virtual Simulator below to test gestures and overlays.';
  } else if (isDesktopPointer) {
    capabilityNotice.hidden = false;
    capabilityNotice.dataset.tone = 'warning';
    capabilityNotice.textContent =
      'Desktop browser detected — native flip gestures require a mobile device with an IMU. Use the Virtual Simulator below.';
  } else {
    capabilityNotice.hidden = true;
    capabilityNotice.textContent = '';
  }
}

interface SavedCalibrationProfile {
  flipVelocityDegPerSec: number;
  flipMaxVelocityDegPerSec: number;
  flipMinAngleDeg: number;
  flipMaxAngleDeg: number;
  drawerMagnitudeThreshold: number;
}

function loadSavedCalibration(): Partial<SavedCalibrationProfile> | null {
  try {
    const raw = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedCalibrationProfile>;
    if (
      typeof parsed.flipVelocityDegPerSec === 'number' &&
      typeof parsed.flipMaxVelocityDegPerSec === 'number' &&
      typeof parsed.flipMinAngleDeg === 'number' &&
      typeof parsed.flipMaxAngleDeg === 'number' &&
      typeof parsed.drawerMagnitudeThreshold === 'number'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveCalibration(profile: SavedCalibrationProfile): void {
  try {
    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota/privacy failures
  }
}

function clearSavedCalibration(): void {
  try {
    window.localStorage.removeItem(CALIBRATION_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

let tuning: TuningState = { ...DEFAULT_TUNING, ...(loadSavedCalibration() ?? {}) };
let useVirtual = false;
let simClutched = false;
let virtualSource = createVirtualSensorSource();
let controller: FlipController | null = null;
let lastTilt = { x: 0, y: 0 };
let pinMode: PinMode = 'off';
let logSeq = 0;
const logEntries: LogEntry[] = [];
let recalFlashTimer: ReturnType<typeof setTimeout> | null = null;
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let calibrationSession: CalibrationSession | null = null;
let calSimClockMs = 5000;
let noiseTimer: ReturnType<typeof setInterval> | null = null;
let noiseSettleTimer: ReturnType<typeof setInterval> | null = null;
let noiseClockMs = 1000;
let noisePhase = 0;

function raisePinnedDock(): void {
  if (!pinnedDock || pinMode === 'off') return;
  if (typeof pinnedDock.showPopover === 'function') {
    try {
      pinnedDock.hidePopover?.();
    } catch {
      // Ignore if not currently open
    }
    try {
      pinnedDock.showPopover();
    } catch {
      // Fallback to fixed positioning CSS
    }
  }
}

function hidePinnedDockNow(): void {
  if (!pinnedDock) return;
  if (typeof pinnedDock.hidePopover === 'function') {
    try {
      pinnedDock.hidePopover();
    } catch {
      // Ignore if not currently open
    }
  }
  pinnedDock.hidden = true;
  updateScrollInsets();
}

function applyPinMode(next: PinMode): void {
  const wasOff = pinMode === 'off';
  pinMode = next;
  if (pinModeSelect) pinModeSelect.value = next;
  if (pinnedModeSelect) pinnedModeSelect.value = next === 'off' ? 'toast' : next;

  if (!pinnedDock) return;
  dockAnim?.cancel();
  dockAnim = null;

  if (next === 'off') {
    if (
      !wasOff &&
      !pinnedDock.hidden &&
      !prefersReducedMotion() &&
      typeof pinnedDock.animate === 'function'
    ) {
      const anim = pinnedDock.animate(
        [
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          { transform: 'translate3d(0, 100%, 0)', opacity: 0 },
        ],
        { duration: 220, easing: EASE_OUT, fill: 'forwards' },
      );
      dockAnim = anim;
      void anim.finished
        .catch(() => {})
        .finally(() => {
          anim.cancel();
          if (dockAnim === anim) dockAnim = null;
          if (pinMode === 'off') hidePinnedDockNow();
        });
      return;
    }
    hidePinnedDockNow();
    return;
  }

  pinnedDock.hidden = false;
  if (pinnedBarTitle) {
    pinnedBarTitle.textContent = next === 'toast' ? 'Latest Event' : 'Pinned Log';
  }
  raisePinnedDock();
  renderPinnedDock();
  updateScrollInsets();
  requestAnimationFrame(() => {
    updateScrollInsets();
    ensureTargetVisible(controller?.getState().activeTarget?.element, 'auto');
  });
  if (wasOff && !prefersReducedMotion() && typeof pinnedDock.animate === 'function') {
    const anim = pinnedDock.animate(
      [
        { transform: 'translate3d(0, 100%, 0)', opacity: 0.6 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      ],
      { duration: 320, easing: EASE_DRAWER },
    );
    dockAnim = anim;
    void anim.finished.finally(() => {
      if (dockAnim === anim) dockAnim = null;
      updateScrollInsets();
      ensureTargetVisible(controller?.getState().activeTarget?.element, 'auto');
    });
  }
}

function createLogItemElement(
  entry: LogEntry,
  openByDefault = false,
  fresh = false,
): EnAccordionItemEl {
  const item = document.createElement('en-accordion-item') as EnAccordionItemEl;
  item.className = 'log-item';
  item.headingLevel = 3;
  item.dataset.logId = String(entry.id);
  if (openByDefault) item.open = true;
  if (fresh) {
    item.dataset.fresh = 'true';
    setTimeout(() => {
      delete item.dataset.fresh;
    }, 240);
  }

  const row = document.createElement('span');
  row.slot = 'label';
  row.className = 'log-row';

  const timeEl = document.createElement('span');
  timeEl.className = 'log-time';
  timeEl.textContent = entry.time;

  const typeEl = document.createElement('span');
  typeEl.className = 'log-type';
  typeEl.textContent = entry.type;

  const sumEl = document.createElement('span');
  sumEl.className = 'log-summary';
  sumEl.textContent = entry.summary;

  const outEl = document.createElement('span');
  outEl.className = `log-outcome ${entry.outcomeStatus}`;
  outEl.textContent = entry.expectedShort;

  row.append(timeEl, typeEl, sumEl, outEl);

  const detailBox = document.createElement('div');
  detailBox.className = 'log-detail';
  const expectedP = document.createElement('p');
  expectedP.textContent = entry.expectedDetail;
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(entry.raw, null, 2);
  detailBox.append(expectedP, pre);

  item.append(row, detailBox);
  item.addEventListener('en-change', () => {
    queueMicrotask(() => updateScrollInsets());
  });
  return item;
}

function renderPinnedDock(): void {
  if (!pinnedContent || pinMode === 'off') return;
  if (logEntries.length === 0) {
    pinnedContent.innerHTML = '<p class="compact-note" style="padding: 4px 2px">No events yet.</p>';
    updateScrollInsets();
    return;
  }
  if (pinMode === 'toast') {
    const latest = logEntries[0];
    if (!latest) return;
    pinnedContent.innerHTML = '';
    pinnedContent.append(createLogItemElement(latest, false, true));
    updateScrollInsets();
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'pinned-drawer-list';
  for (const entry of logEntries.slice(0, 40)) {
    wrap.append(createLogItemElement(entry, false, false));
  }
  pinnedContent.innerHTML = '';
  pinnedContent.append(wrap);
  updateScrollInsets();
}

function pushLog(entry: Omit<LogEntry, 'id' | 'time'>): void {
  const now = new Date();
  const time = now.toTimeString().slice(0, 8);
  const full: LogEntry = {
    id: ++logSeq,
    time,
    ...entry,
  };
  logEntries.unshift(full);
  if (logEntries.length > 80) logEntries.length = 80;

  if (logEl) {
    logEl.prepend(createLogItemElement(full, false, true));
    while (logEl.children.length > 80) {
      logEl.lastElementChild?.remove();
    }
  }
  renderPinnedDock();
}

function clearLogs(): void {
  logEntries.length = 0;
  if (logEl) logEl.innerHTML = '';
  renderPinnedDock();
}

function syncDerivedTuningDisplays(): void {
  if (drawerThresholdNote) {
    drawerThresholdNote.textContent = `Drawers require ≥ ${Math.round(tuning.drawerMagnitudeThreshold * 100)}% flip`;
  }
  if (barAngle) barAngle.max = tuning.flipMaxAngleDeg;
  if (barVel) barVel.max = tuning.flipMaxVelocityDegPerSec;
}

function syncTuningUI(): void {
  for (const key of SLIDER_KEYS) {
    const el = document.getElementById(`tune-${key}`) as EnSliderEl | null;
    const val = tuning[key];
    if (el && typeof val === 'number') {
      el.value = val;
    }
  }
  for (const key of SWITCH_KEYS) {
    const el = document.getElementById(`tune-${key}`) as EnSwitchEl | null;
    const val = tuning[key];
    if (el && typeof val === 'boolean') {
      el.checked = val;
    }
  }
  if (focusStrategySelect) {
    focusStrategySelect.value = tuning.focusStrategy;
  }
  syncDerivedTuningDisplays();
}

function renderState(): void {
  if (!controller) return;
  const s = controller.getState();
  setBadge(
    badgeStatus,
    `status: ${s.status}`,
    s.status === 'active'
      ? 'success'
      : s.status === 'error'
        ? 'danger'
        : s.status === 'degraded'
          ? 'warning'
          : 'neutral',
  );
  setBadge(badgeClutch, `clutch: ${s.clutched ? 'ON' : 'off'}`, s.clutched ? 'accent' : 'neutral');
  setBadge(badgeHand, `hand: ${s.handedness}`, 'neutral');
  setBadge(
    badgeGyro,
    `gyro: ${s.degradedGyro ? 'degraded' : 'ok'}`,
    s.degradedGyro ? 'warning' : 'success',
  );
  setBadge(
    badgeTarget,
    `target: ${s.activeTarget ? `${s.activeTarget.label} (${s.activeRegionId})` : 'none'}`,
    s.activeTarget ? 'accent' : 'neutral',
  );
  const overlay = getActiveOverlayDescription();
  setBadge(badgeLayer, `layer: ${overlay ?? 'none'}`, overlay ? 'success' : 'neutral');
  if (!caps.hasWakeLock) {
    setBadge(badgeWakeLock, 'wake-lock: n/a', 'neutral');
  } else if (s.wakeLockActive) {
    setBadge(badgeWakeLock, 'wake-lock: active', 'accent');
  } else {
    setBadge(badgeWakeLock, 'wake-lock: off', 'neutral');
  }
  syncMotionFab();
  renderNoiseFloor();
}

function isControllerRunning(): boolean {
  const status = controller?.getState().status;
  return status === 'active' || status === 'degraded' || status === 'starting';
}

function syncMotionFab(): void {
  if (!motionFab) return;
  const running = isControllerRunning();
  motionFab.pressed = running;
  motionFab.variant = running ? 'secondary' : 'primary';
  motionFab.setAttribute('aria-label', running ? 'Stop motion' : 'Enable motion');
  if (running) {
    motionFab.dataset.running = 'true';
  } else {
    delete motionFab.dataset.running;
  }
  if (motionFabLabel) {
    motionFabLabel.textContent = running ? 'Stop Motion' : 'Enable Motion';
  }
}

function renderNoiseFloor(): void {
  if (!mNoise) return;
  const ambient = controller?.getState().ambientNoise;
  if (!ambient?.enabled) {
    mNoise.textContent = `off (${tuning.flipVelocityDegPerSec}°/s · ${tuning.flipMinAngleDeg.toFixed(1)}°)`;
    return;
  }
  mNoise.textContent = `${Math.round(ambient.noiseDegPerSec)}°/s → ${Math.round(ambient.effectiveFlipVelocityDegPerSec)}°/s · ${ambient.effectiveFlipMinAngleDeg.toFixed(1)}°`;
}

function renderCalibrationUI(progress: CalibrationProgress): void {
  const totalTarget = progress.lightTarget + progress.deepTarget;
  const capturedCount = progress.lightCount + progress.deepCount;
  if (calProgress) {
    calProgress.max = totalTarget;
    calProgress.value = capturedCount;
  }
  if (calCountNote) {
    calCountNote.textContent = `${capturedCount} of ${totalTarget} captured`;
  }
  if (calPhaseBadge) {
    if (progress.phase === 'light') {
      calPhaseBadge.textContent = `Light ${progress.lightCount}/${progress.lightTarget}`;
      calPhaseBadge.variant = 'accent';
    } else if (progress.phase === 'deep') {
      calPhaseBadge.textContent = `Deep ${progress.deepCount}/${progress.deepTarget}`;
      calPhaseBadge.variant = 'warning';
    } else {
      calPhaseBadge.textContent = 'Ready';
      calPhaseBadge.variant = 'success';
    }
  }
  if (calInstruction) {
    if (progress.phase === 'light') {
      const rem = progress.lightTarget - progress.lightCount;
      calInstruction.textContent = `Perform ${rem} more comfortable light wrist ${rem === 1 ? 'flip' : 'flips'} (any direction).`;
    } else if (progress.phase === 'deep') {
      const rem = progress.deepTarget - progress.deepCount;
      calInstruction.textContent = `Now perform ${rem} more deliberate deep drawer ${rem === 1 ? 'flip' : 'flips'}.`;
    } else {
      calInstruction.textContent =
        'Calibration complete. Review your derived thresholds and apply.';
    }
  }
  if (calSamples) {
    const all = [...progress.lightSamples, ...progress.deepSamples];
    calSamples.innerHTML = all
      .map(
        (s) =>
          `<span class="cal-sample-chip">${s.phase === 'light' ? 'L' : 'D'} · ${s.type.replace('flip-', '')} · ${Math.round(s.peakVelocityDegPerSec)}°/s · ${s.angleDeg.toFixed(1)}°</span>`,
      )
      .join('');
  }
  if (calSimBtn) {
    (calSimBtn as HTMLElement & { disabled: boolean }).disabled = progress.phase === 'complete';
  }
  if (calApplyBtn) {
    calApplyBtn.disabled = progress.phase !== 'complete' || !progress.result;
  }
  if (calSummary) {
    if (progress.result) {
      const res = progress.result;
      delete calSummary.dataset.pending;
      if (calResFloor) {
        calResFloor.textContent = `${res.thresholds.flipVelocityDegPerSec}°/s · ${res.thresholds.flipMinAngleDeg}°`;
      }
      if (calResCeil) {
        calResCeil.textContent = `${res.thresholds.flipMaxVelocityDegPerSec}°/s · ${res.thresholds.flipMaxAngleDeg}°`;
      }
      if (calResDrawer) {
        calResDrawer.textContent = `≥ ${Math.round(res.drawerMagnitudeThreshold * 100)}% (${res.drawerMagnitudeThreshold.toFixed(2)})`;
      }
      if (calResQuality) {
        calResQuality.textContent =
          res.separationQuality === 'good' ? 'Good separation' : 'Narrow separation';
        calResQuality.variant = res.separationQuality === 'good' ? 'success' : 'warning';
      }
    } else {
      calSummary.dataset.pending = 'true';
      if (calResFloor) calResFloor.textContent = '—';
      if (calResCeil) calResCeil.textContent = '—';
      if (calResDrawer) calResDrawer.textContent = '—';
      if (calResQuality) {
        calResQuality.textContent = 'Pending';
        calResQuality.variant = 'neutral';
      }
    }
  }
}

function flashRecalBadge(reason: 'manual' | 'auto' | 'clutch'): void {
  setBadge(badgeRecal, `recal: ${reason}`, 'accent');
  if (recalFlashTimer !== null) clearTimeout(recalFlashTimer);
  recalFlashTimer = setTimeout(() => {
    recalFlashTimer = null;
    setBadge(badgeRecal, `recal: ${reason}`, 'success');
  }, 900);
}

let lastRawUpdateMs = 0;
let pendingRawSample: MotionSample | null = null;
let rawUpdateTimer: ReturnType<typeof setTimeout> | null = null;
let rawRafId: number | null = null;

function clearScheduledRawTelemetry(): void {
  if (rawUpdateTimer !== null) {
    clearTimeout(rawUpdateTimer);
    rawUpdateTimer = null;
  }
  if (rawRafId !== null) {
    cancelAnimationFrame(rawRafId);
    rawRafId = null;
  }
  pendingRawSample = null;
}

function flushRawTelemetry(): void {
  rawRafId = null;
  const sample = pendingRawSample;
  if (!sample) return;
  pendingRawSample = null;
  lastRawUpdateMs = performance.now();

  if (mRawRot) {
    const r = sample.rotationRate;
    mRawRot.textContent = r
      ? `${r.alpha.toFixed(0)} / ${r.beta.toFixed(0)} / ${r.gamma.toFixed(0)} deg/s`
      : 'null (no gyro)';
  }
  if (mRawGrav) {
    const g = sample.accelerationIncludingGravity;
    mRawGrav.textContent = g
      ? `${g.x.toFixed(2)} / ${g.y.toFixed(2)} / ${g.z.toFixed(2)} m/s²`
      : '—';
  }
  if (mRawDt) {
    mRawDt.textContent = `${sample.intervalMs.toFixed(1)} ms`;
  }
  renderNoiseFloor();
}

function scheduleRawTelemetry(sample: MotionSample): void {
  pendingRawSample = sample;
  const elapsed = performance.now() - lastRawUpdateMs;
  if (elapsed >= 80) {
    if (rawUpdateTimer !== null) {
      clearTimeout(rawUpdateTimer);
      rawUpdateTimer = null;
    }
    if (rawRafId === null) {
      rawRafId = requestAnimationFrame(flushRawTelemetry);
    }
    return;
  }
  if (rawUpdateTimer === null && rawRafId === null) {
    rawUpdateTimer = setTimeout(() => {
      rawUpdateTimer = null;
      if (rawRafId === null) {
        rawRafId = requestAnimationFrame(flushRawTelemetry);
      }
    }, 80 - elapsed);
  }
}

function tapSensorSource(inner: SensorSource): SensorSource {
  return {
    requestPermission: inner.requestPermission?.bind(inner),
    start(handlers: SensorSourceHandlers) {
      return inner.start({
        onMotion(sample) {
          scheduleRawTelemetry(sample);
          if (
            calibrationDialog?.open &&
            calibrationSession &&
            calibrationSession.getProgress().phase !== 'complete'
          ) {
            const progress = calibrationSession.pushMotion(sample);
            renderCalibrationUI(progress);
          }
          handlers.onMotion(sample);
        },
        onOrientation: handlers.onOrientation,
        onClutch: (sample) => {
          syncClutchVisualState(sample);
          handlers.onClutch?.(sample);
        },
        onError: handlers.onError,
      });
    },
    stop() {
      clearScheduledRawTelemetry();
      syncClutchVisualState(null);
      inner.stop();
    },
  };
}

function mountController(
  mode: NavigationMode,
  clutchMode: ClutchMode,
  virtual: boolean,
  initialTarget?: HTMLElement,
): void {
  controller?.destroy();
  clearScheduledRawTelemetry();
  syncClutchVisualState(null);
  useVirtual = virtual;
  if (sourceToggleBtn) {
    sourceToggleBtn.textContent = virtual ? 'Use Hardware IMU' : 'Use Virtual Sim';
  }
  virtualSource = createVirtualSensorSource();
  const baseSource = virtual
    ? virtualSource
    : createBrowserSensorSource({
        clutch: { mode: clutchMode, holdDelayMs: tuning.holdDelayMs },
        preferGenericSensors: tuning.preferGenericSensors,
      });
  const source = tapSensorSource(baseSource);

  controller = createFlipIt({
    source,
    gestures: {
      flipVelocityDegPerSec: tuning.flipVelocityDegPerSec,
      flipMaxVelocityDegPerSec: tuning.flipMaxVelocityDegPerSec,
      flipMinAngleDeg: tuning.flipMinAngleDeg,
      flipMaxAngleDeg: tuning.flipMaxAngleDeg,
      peakCaptureWindowMs: tuning.peakCaptureWindowMs,
      flipCooldownMs: tuning.flipCooldownMs,
      requireReturn: tuning.requireReturn,
      returnWindowMs: tuning.returnWindowMs,
      axisDominanceRatio: tuning.axisDominanceRatio,
      adaptiveNoiseFloor: tuning.adaptiveNoiseFloor,
      adaptiveNoiseMargin: tuning.adaptiveNoiseMargin,
      backTapImpulseMps2: tuning.backTapImpulseMps2,
      backTapMaxImpulseMps2: tuning.backTapMaxImpulseMps2,
      backTapMaxRotationDegPerSec: tuning.backTapMaxRotationDegPerSec,
      doubleTapWindowMs: tuning.doubleTapWindowMs,
      tiltDeadzoneDeg: tuning.tiltDeadzoneDeg,
      tiltMaxAngleDeg: tuning.tiltMaxAngleDeg,
      autoRecalibrateDelayMs: tuning.autoRecalibrateDelayMs,
      autoRecalibrateVelocityDegPerSec: tuning.autoRecalibrateVelocityDegPerSec,
      autoRecalibrateRadiusDeg: tuning.autoRecalibrateRadiusDeg,
      autoRecalibrateWhileClutched: tuning.autoRecalibrateWhileClutched,
    },
    clutch: { mode: clutchMode, holdDelayMs: tuning.holdDelayMs },
    navigator: {
      mode,
      viewportOnly: tuning.viewportOnly,
      focusStrategy: tuning.focusStrategy,
      scrollStepPx: tuning.scrollStepPx,
      tiltScroll: tuning.tiltScroll,
      initialTarget,
    },
    watchdogTimeoutMs: virtual ? 0 : tuning.watchdogTimeoutMs,
    haptics: tuning.haptics,
    pauseOnHidden: tuning.pauseOnHidden,
    wakeLock: {
      enabled: tuning.wakeLock,
      timeoutMs: tuning.wakeLockTimeoutMs,
    },
    dispatchDomEvents: tuning.dispatchDomEvents,
  });

  controller.addEventListener('flip-statechange', () => renderState());

  controller.addEventListener('flip-recalibrate', (e) => {
    const { reason, timestamp } = e.detail;
    flashRecalBadge(reason);
    pushLog({
      kind: 'recal',
      type: 'flip-recalibrate',
      summary: `reason=${reason}`,
      expectedShort: '→ Zero baseline ✓',
      expectedDetail:
        reason === 'auto'
          ? 'Expected: Ongoing stillness debounce completed; snapped baseline posture to neutral (0, 0) and reset tilt filters.'
          : reason === 'clutch'
            ? 'Expected: Thumb clutch engaged; zeroed baseline posture to current grip angle.'
            : 'Expected: Manual recalibration requested; zeroed baseline posture to current orientation.',
      outcomeStatus: 'ok',
      raw: { reason, timestamp },
    });
  });

  controller.addEventListener('flip-error', (e) => {
    pushLog({
      kind: 'error',
      type: 'flip-error',
      summary: `${e.detail.code}`,
      expectedShort: '→ Show fallback',
      expectedDetail: `Expected: Surface fallback UI or Desktop Sim because sensor error "${e.detail.code}" occurred.`,
      outcomeStatus: 'fail',
      raw: { code: e.detail.code, message: e.detail.message },
    });
    if (statusLine) statusLine.textContent = `Error (${e.detail.code}): ${e.detail.message}`;
    renderState();
  });

  controller.addEventListener('flip-gesture', (e) => {
    if (
      calibrationDialog?.open &&
      calibrationSession &&
      calibrationSession.getProgress().phase !== 'complete'
    ) {
      e.preventDefault();
      return;
    }
    const g = e.detail;
    if (g.kind === 'continuous') {
      lastTilt = { x: g.tiltX, y: g.tiltY };
      if (tiltDot) {
        const px = g.tiltX * 42;
        const py = g.tiltY * 42;
        tiltDot.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
      }
      if (mDur) {
        mDur.textContent = `tilt · (${g.tiltX.toFixed(2)}, ${g.tiltY.toFixed(2)})`;
      }
      return;
    }

    const magPct = Math.round(g.magnitude * 100);
    if (mGesture) mGesture.textContent = g.type;
    if (mMag) mMag.textContent = `${magPct}%`;
    if (barMag) barMag.value = magPct;

    const overlay = getActiveOverlayDescription();
    const expectedMap: Record<string, string> = {
      'flip-right': 'Map to command "next" (step forward, or scrub <flip-slider> if active).',
      'flip-left': 'Map to command "prev" (step backward, or scrub <flip-slider> if active).',
      'flip-up': overlay
        ? `Top layer ${overlay} is open -> map to "dismiss" and close it.`
        : 'No top-layer modal open -> map to "dismiss" (exit local mode or safe no-op).',
      'flip-down': 'Map to "activate" on the currently highlighted target.',
      'double-back-tap': 'Map to "activate" on the currently highlighted target.',
      'back-tap': 'Unbound by default (no command expected; gesture telemetry only).',
    };

    if ('angleDeg' in g) {
      if (isFlipDirectionGesture(g)) {
        pulseGestureCell(g.type);
      }
      if (mAngle) mAngle.textContent = `${g.angleDeg.toFixed(1)}°`;
      if (barAngle) barAngle.value = Math.min(tuning.flipMaxAngleDeg, g.angleDeg);
      if (mVel) mVel.textContent = `${Math.round(g.peakVelocityDegPerSec)} deg/s`;
      if (barVel) barVel.value = Math.min(tuning.flipMaxVelocityDegPerSec, g.peakVelocityDegPerSec);
      if (mDur) {
        mDur.textContent = `${Math.round(g.durationMs)} ms · (${lastTilt.x.toFixed(2)}, ${lastTilt.y.toFixed(2)})`;
      }
      setOverlayLiveStatus(
        `${g.type} (peak ${Math.round(g.peakVelocityDegPerSec)}°/s, ${g.angleDeg.toFixed(1)}°) → ${g.type === 'flip-up' ? 'dismiss' : g.type}`,
      );
      pushLog({
        kind: 'gesture',
        type: 'flip-gesture',
        summary: `${g.type} mag=${g.magnitude.toFixed(2)} ${g.angleDeg.toFixed(1)}°`,
        expectedShort: `→ Expect: ${g.type === 'flip-right' ? 'next' : g.type === 'flip-left' ? 'prev' : g.type === 'flip-up' ? 'dismiss' : 'activate'}`,
        expectedDetail: e.defaultPrevented
          ? 'Expected: Gesture was preventDefault()-ed; no command should fire.'
          : (expectedMap[g.type] ?? 'Dispatch bound command.'),
        outcomeStatus: e.defaultPrevented ? 'warn' : 'info',
        raw: { ...g, defaultPrevented: e.defaultPrevented },
      });
    } else {
      if (mAngle) mAngle.textContent = '—';
      if (barAngle) barAngle.value = 0;
      if (mVel) mVel.textContent = `${g.peakImpulseMps2.toFixed(1)} m/s²`;
      if (barVel) {
        barVel.value = Math.min(
          tuning.flipMaxVelocityDegPerSec,
          (g.peakImpulseMps2 / 15) * tuning.flipMaxVelocityDegPerSec,
        );
      }
      setOverlayLiveStatus(`${g.type} (z=${g.peakImpulseMps2.toFixed(1)} m/s²)`);
      pushLog({
        kind: 'gesture',
        type: 'flip-gesture',
        summary: `${g.type} mag=${g.magnitude.toFixed(2)} ${g.peakImpulseMps2.toFixed(1)}m/s²`,
        expectedShort: g.type === 'back-tap' ? '→ Unbound' : '→ Expect: activate',
        expectedDetail: e.defaultPrevented
          ? 'Expected: Gesture was preventDefault()-ed; no command should fire.'
          : (expectedMap[g.type] ?? 'Telemetry only.'),
        outcomeStatus: g.type === 'back-tap' ? 'info' : e.defaultPrevented ? 'warn' : 'info',
        raw: { ...g, defaultPrevented: e.defaultPrevented },
      });
    }
  });

  controller.addEventListener('flip-command', (e) => {
    const { command, target, sourceGesture } = e.detail;
    const beforeTargetEl = target?.element ?? null;
    const beforeOverlay = getActiveOverlayDescription();
    const claimed = e.defaultPrevented;
    setOverlayLiveStatus(
      `command: ${command}${claimed ? ' (preventDefault)' : ''} on ${target?.label ?? beforeOverlay ?? 'root'}`,
    );

    queueMicrotask(() => {
      const afterTarget = controller?.getState().activeTarget ?? null;
      const afterOverlay = getActiveOverlayDescription();
      let expectedShort = `→ ${command}`;
      let expectedDetail = `Expected command "${command}" to execute on ${target?.label ?? 'root'}.`;
      let outcomeStatus: OutcomeStatus = 'ok';

      if (claimed) {
        expectedShort = '→ Claimed locally ✓';
        expectedDetail = `Expected: Local listener on ${target?.label ?? 'DOM'} called preventDefault(); default "${command}" navigation was skipped.`;
        outcomeStatus = 'warn';
      } else if (command === 'dismiss') {
        if (beforeOverlay) {
          const closed = afterOverlay !== beforeOverlay;
          expectedShort = closed ? '→ Closed overlay ✓' : '→ Overlay still open ✗';
          expectedDetail = closed
            ? `Expected: Close ${beforeOverlay}. Observed: Overlay closed cleanly and targetCount updated to ${controller?.getState().targetCount ?? 0}.`
            : `Expected: Close ${beforeOverlay}. Observed: Overlay remained open!`;
          outcomeStatus = closed ? 'ok' : 'fail';
        } else {
          expectedShort = '→ No overlay open';
          expectedDetail =
            'Expected: Dismiss topmost modal/popover. Observed: No dismissible top-layer overlay was open.';
          outcomeStatus = 'info';
        }
      } else if (command === 'next' || command === 'prev') {
        const moved = afterTarget?.element !== beforeTargetEl || afterTarget !== null;
        expectedShort = moved ? `→ Focus: ${afterTarget?.label ?? 'none'} ✓` : '→ No target';
        expectedDetail = `Expected: Step focus ${command === 'next' ? 'forward' : 'backward'}. Observed: ${target?.label ?? 'none'} → ${afterTarget?.label ?? 'none'}.`;
        outcomeStatus = moved ? 'ok' : 'warn';
      } else if (command === 'next-region' || command === 'prev-region') {
        expectedShort = `→ Region: ${afterTarget?.regionId ?? 'none'} ✓`;
        expectedDetail = `Expected: Jump to ${command === 'next-region' ? 'next' : 'previous'} landmark region. Observed: ${target?.regionId ?? 'none'} → ${afterTarget?.regionId ?? 'none'} (${afterTarget?.label ?? 'none'}).`;
        outcomeStatus = afterTarget ? 'ok' : 'warn';
      } else if (command === 'activate') {
        expectedShort = target ? `→ Click: ${target.label}` : '→ No target';
        expectedDetail = target
          ? `Expected: Dispatch cancelable flip-activate on "${target.label}" and call click() if unprevented.`
          : 'Expected: Activate current target. Observed: No target was highlighted yet.';
        outcomeStatus = target ? 'ok' : 'warn';
      }

      pushLog({
        kind: 'command',
        type: 'flip-command',
        summary: `${command} (${target?.label ?? 'root'})`,
        expectedShort,
        expectedDetail,
        outcomeStatus,
        raw: {
          command,
          target: target?.label ?? null,
          regionId: target?.regionId ?? null,
          defaultPrevented: claimed,
          bubbles: e.bubbles,
          composed: e.composed,
          sourceGesture,
        },
      });
    });
  });

  controller.addEventListener('flip-activate', (e) => {
    pushLog({
      kind: 'activate',
      type: 'flip-activate',
      summary: `${e.detail.target.label}`,
      expectedShort: e.defaultPrevented ? '→ click() canceled' : '→ click() sent ✓',
      expectedDetail: e.defaultPrevented
        ? `Expected: flip-activate was preventDefault()-ed on "${e.detail.target.label}"; synthetic click() skipped.`
        : `Expected: Synthetic click() dispatched on "${e.detail.target.label}".`,
      outcomeStatus: e.defaultPrevented ? 'warn' : 'ok',
      raw: {
        target: e.detail.target.label,
        command: e.detail.command,
        defaultPrevented: e.defaultPrevented,
      },
    });
  });

  controller.addEventListener('flip-targetchange', (e) => {
    const next = e.detail.current;
    pushLog({
      kind: 'target',
      type: 'flip-targetchange',
      summary: `${e.detail.previous?.label ?? 'none'} → ${next?.label ?? 'none'}`,
      expectedShort: next ? `→ ${next.regionId}` : '→ none',
      expectedDetail: `Expected: Highlight ring (data-flip-active="true") moved from "${e.detail.previous?.label ?? 'none'}" to "${next?.label ?? 'none'}"${tuning.scrollIntoView && next ? ' and scrolled into view' : ''}.`,
      outcomeStatus: 'info',
      raw: {
        previous: e.detail.previous?.label ?? null,
        current: next?.label ?? null,
        regionId: next?.regionId ?? null,
        scrollIntoView: tuning.scrollIntoView,
      },
    });
    renderState();
    ensureTargetVisible(next?.element);
    requestAnimationFrame(() => {
      updateScrollInsets();
      ensureTargetVisible(controller?.getState().activeTarget?.element, 'auto');
    });
  });

  renderState();
}

function rebuildPreservingTarget(
  mode: NavigationMode,
  clutchMode: ClutchMode,
  virtual: boolean,
): Promise<void> {
  const status = controller?.getState().status;
  const wasActive = status === 'active' || status === 'degraded';
  const prevTarget = controller?.getState().activeTarget?.element;
  mountController(mode, clutchMode, virtual, prevTarget?.isConnected ? prevTarget : undefined);
  if (wasActive && controller) {
    return controller.start().then(() => {
      renderState();
    });
  }
  controller?.refreshTargets();
  renderState();
  return Promise.resolve();
}

function scheduleRebuildFromTuning(): void {
  if (rebuildTimer !== null) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(async () => {
    rebuildTimer = null;
    const status = controller?.getState().status;
    const wasActive = status === 'active' || status === 'degraded';
    await rebuildPreservingTarget(
      (modeSelect?.value as NavigationMode) || 'cycle',
      (clutchSelect?.value as ClutchMode) || 'optional',
      useVirtual,
    );
    pushLog({
      kind: 'info',
      type: 'tuning',
      summary: 'Applied live tuning',
      expectedShort: wasActive ? '→ Restarted ✓' : '→ Ready',
      expectedDetail: `Expected: Rebuilt controller with updated thresholds (${useVirtual ? 'virtual sim' : 'hardware IMU'}).`,
      outcomeStatus: 'info',
      raw: { ...tuning },
    });
  }, 150);
}

// Wire En Reve sliders via `en-change`
for (const key of SLIDER_KEYS) {
  const el = document.getElementById(`tune-${key}`) as EnSliderEl | null;
  el?.addEventListener('en-change', (event) => {
    if (event.defaultPrevented) return;
    const detail = (event as CustomEvent<EnChangeDetail<number>>).detail;
    const nextVal = typeof detail?.proposed === 'number' ? detail.proposed : Number(el.value);
    (tuning as unknown as Record<string, number | boolean | string>)[key] = nextVal;
    if (
      key === 'drawerMagnitudeThreshold' ||
      key === 'flipMaxAngleDeg' ||
      key === 'flipMaxVelocityDegPerSec'
    ) {
      syncDerivedTuningDisplays();
    }
    if (key !== 'drawerMagnitudeThreshold') {
      scheduleRebuildFromTuning();
    }
  });
}

// Wire En Reve switches via `en-change`
for (const key of SWITCH_KEYS) {
  const el = document.getElementById(`tune-${key}`) as EnSwitchEl | null;
  el?.addEventListener('en-change', (event) => {
    if (event.defaultPrevented) return;
    const detail = (event as CustomEvent<EnChangeDetail<boolean>>).detail;
    const nextVal = typeof detail?.proposed === 'boolean' ? detail.proposed : el.checked;
    (tuning as unknown as Record<string, number | boolean | string>)[key] = nextVal;
    if (key !== 'scrollIntoView') {
      scheduleRebuildFromTuning();
    }
  });
}

focusStrategySelect?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<string>>).detail;
  const nextVal = (detail?.proposed || focusStrategySelect.value) as 'attribute' | 'native-focus';
  tuning.focusStrategy = nextVal;
  scheduleRebuildFromTuning();
});

function stopWalkNoise(): void {
  if (noiseTimer !== null) {
    clearInterval(noiseTimer);
    noiseTimer = null;
  }
  if (noiseSettleTimer !== null) {
    clearInterval(noiseSettleTimer);
    noiseSettleTimer = null;
  }
  if (simNoiseBtn) {
    simNoiseBtn.pressed = false;
    simNoiseBtn.textContent = 'Walk Noise';
  }
}

resetTuningBtn?.addEventListener('click', () => {
  clearSavedCalibration();
  tuning = { ...DEFAULT_TUNING };
  syncTuningUI();
  scheduleRebuildFromTuning();
});

async function ensureVirtualStarted(): Promise<void> {
  if (!useVirtual) {
    mountController(
      (modeSelect?.value as NavigationMode) || 'cycle',
      (clutchSelect?.value as ClutchMode) || 'optional',
      true,
    );
  }
  if (controller?.getState().status !== 'active') {
    await controller?.start();
    if (statusLine) statusLine.textContent = 'Virtual simulator active';
    renderState();
  }
}

motionFab?.addEventListener('en-change', async (event) => {
  if (event.defaultPrevented) return;
  event.preventDefault();
  if (isControllerRunning()) {
    stopWalkNoise();
    controller?.stop();
    if (statusLine) statusLine.textContent = 'Stopped';
    renderState();
    return;
  }

  stopWalkNoise();
  mountController(
    (modeSelect?.value as NavigationMode) || 'cycle',
    (clutchSelect?.value as ClutchMode) || 'optional',
    false,
  );
  if (!controller) return;
  const perm = await controller.requestPermission();
  if (!perm.ok) {
    pushLog({
      kind: 'error',
      type: 'permission',
      summary: perm.error.code,
      expectedShort: '→ Prompt denied',
      expectedDetail: `Expected: Browser permission grant. Observed: ${perm.error.message}`,
      outcomeStatus: 'fail',
      raw: { ...perm.error },
    });
    if (statusLine) {
      statusLine.textContent = `Permission (${perm.error.code}): ${perm.error.message}`;
    }
    syncMotionFab();
    return;
  }
  const started = await controller.start();
  if (statusLine) {
    statusLine.textContent = started.ok
      ? 'Hardware sensors active — tilt or flip!'
      : `Start failed (${started.error.code}): ${started.error.message}`;
  }
  pushLog({
    kind: started.ok ? 'info' : 'error',
    type: 'start',
    summary: started.ok ? 'hardware IMU active' : started.error.code,
    expectedShort: started.ok ? '→ Listening ✓' : '→ Start failed',
    expectedDetail: started.ok
      ? 'Expected: Receive DeviceMotion/Orientation events and auto-recalibrate when settled.'
      : `Expected: Start sensor source. Observed: ${started.error.message}`,
    outcomeStatus: started.ok ? 'ok' : 'fail',
    raw: started.ok ? { ok: true } : { ...started.error },
  });
  renderState();
});

recalibrateBtn?.addEventListener('click', () => {
  controller?.recalibrate();
});

sourceToggleBtn?.addEventListener('click', async () => {
  if (useVirtual) {
    stopWalkNoise();
    mountController(
      (modeSelect?.value as NavigationMode) || 'cycle',
      (clutchSelect?.value as ClutchMode) || 'optional',
      false,
    );
    if (statusLine) statusLine.textContent = 'Switched to hardware IMU (tap Enable Motion)';
  } else {
    await ensureVirtualStarted();
  }
});

modeSelect?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<string>>).detail;
  const nextMode = (detail?.proposed || modeSelect.value) as NavigationMode;
  queueMicrotask(() => {
    void rebuildPreservingTarget(
      nextMode,
      (clutchSelect?.value as ClutchMode) || 'optional',
      useVirtual,
    );
  });
});

clutchSelect?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<string>>).detail;
  const nextClutch = (detail?.proposed || clutchSelect.value) as ClutchMode;
  queueMicrotask(() => {
    void rebuildPreservingTarget(
      (modeSelect?.value as NavigationMode) || 'cycle',
      nextClutch,
      useVirtual,
    );
  });
});

let simClockMs = 1000;

function emitScaledFlipBurst(gesture: DiscreteGestureType, targetMagnitude: number): void {
  const dt = 16;
  const peakVel =
    tuning.flipVelocityDegPerSec +
    targetMagnitude * Math.max(1, tuning.flipMaxVelocityDegPerSec - tuning.flipVelocityDegPerSec);
  const targetAngle =
    tuning.flipMinAngleDeg +
    targetMagnitude * Math.max(1, tuning.flipMaxAngleDeg - tuning.flipMinAngleDeg);

  // Advance past cooldown window
  simClockMs += Math.max(450, tuning.flipCooldownMs + 100);
  const frameCount = 10;
  const neededVel = Math.max(peakVel, (targetAngle * 1000) / ((frameCount - 1) * dt));
  const rateFor = (v: number) =>
    gesture === 'flip-left'
      ? { alpha: 0, beta: -v, gamma: 0 }
      : gesture === 'flip-right'
        ? { alpha: 0, beta: v, gamma: 0 }
        : gesture === 'flip-up'
          ? { alpha: -v, beta: 0, gamma: 0 }
          : { alpha: v, beta: 0, gamma: 0 };

  for (let i = 0; i < frameCount; i++) {
    simClockMs += dt;
    virtualSource.emitMotion({
      rotationRate: rateFor(neededVel),
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      intervalMs: dt,
      timestamp: simClockMs,
    });
  }
  simClockMs += dt;
  virtualSource.emitMotion({
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
    intervalMs: dt,
    timestamp: simClockMs,
  });
}

let simDispatching = false;
for (const btn of document.querySelectorAll<HTMLElement>('[data-sim]')) {
  btn.addEventListener('click', async () => {
    if (simDispatching) return;
    simDispatching = true;
    try {
      await ensureVirtualStarted();
      const gesture = btn.dataset.sim as DiscreteGestureType | undefined;
      const magnitude = Number(btn.dataset.mag ?? 0.5);
      if (!gesture) return;
      const isFlip =
        gesture === 'flip-left' ||
        gesture === 'flip-right' ||
        gesture === 'flip-up' ||
        gesture === 'flip-down';
      if (isFlip) {
        emitScaledFlipBurst(gesture, magnitude);
      } else {
        virtualSource.simulateGesture(gesture, { magnitude });
      }
      if (isFlip) {
        if (tuning.requireReturn) {
          const returnRate = Math.max(40, tuning.flipVelocityDegPerSec * 0.9);
          const rotationRate =
            gesture === 'flip-right'
              ? { alpha: 0, beta: -returnRate, gamma: 0 }
              : gesture === 'flip-left'
                ? { alpha: 0, beta: returnRate, gamma: 0 }
                : gesture === 'flip-down'
                  ? { alpha: -returnRate, beta: 0, gamma: 0 }
                  : { alpha: returnRate, beta: 0, gamma: 0 };
          for (let i = 0; i < 3; i++) {
            simClockMs += 16;
            virtualSource.emitMotion({
              rotationRate,
              accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
              intervalMs: 16,
              timestamp: simClockMs,
            });
          }
        }
        // Always emit 5 neutral tail frames (80ms) to clear REBOUND_NEUTRAL_HOLD_MS (60ms)
        for (let i = 0; i < 5; i++) {
          simClockMs += 16;
          virtualSource.emitMotion({
            rotationRate: { alpha: 0, beta: 0, gamma: 0 },
            accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
            intervalMs: 16,
            timestamp: simClockMs,
          });
        }
      }
    } finally {
      simDispatching = false;
    }
  });
}

simClutchBtn?.addEventListener('en-change', async (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<boolean | 'mixed'>>).detail;
  await ensureVirtualStarted();
  simClutched = detail?.proposed === true;
  simClutchBtn.pressed = simClutched;
  virtualSource.emitClutch({
    active: simClutched,
    handedness: 'right',
    clientX: 320,
    clientY: 600,
  });
  simClutchBtn.textContent = simClutched ? 'Clutch: ON' : 'Clutch';
});

simNoiseBtn?.addEventListener('en-change', async (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<boolean | 'mixed'>>).detail;
  const enable = detail?.proposed === true;
  if (!enable) {
    stopWalkNoise();
    if (useVirtual && controller?.getState().status === 'active') {
      let ticks = 0;
      noiseSettleTimer = setInterval(() => {
        ticks += 1;
        noiseClockMs += 50;
        virtualSource.emitMotion({
          rotationRate: { alpha: 0, beta: 0, gamma: 0 },
          accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
          intervalMs: 50,
          timestamp: noiseClockMs,
        });
        renderNoiseFloor();
        const noise = controller?.getState().ambientNoise.noiseDegPerSec ?? 0;
        if (noise < 1 || ticks >= 120) {
          if (noiseSettleTimer !== null) {
            clearInterval(noiseSettleTimer);
            noiseSettleTimer = null;
          }
        }
      }, 50);
    }
    renderNoiseFloor();
    return;
  }
  await ensureVirtualStarted();
  if (noiseSettleTimer !== null) {
    clearInterval(noiseSettleTimer);
    noiseSettleTimer = null;
  }
  simNoiseBtn.pressed = true;
  simNoiseBtn.textContent = 'Walk Noise: ON';
  if (noiseTimer !== null) clearInterval(noiseTimer);
  noiseTimer = setInterval(() => {
    noisePhase += 0.65;
    noiseClockMs += 50;
    const wave = Math.sin(noisePhase);
    virtualSource.emitMotion({
      rotationRate: {
        alpha: Math.round(wave * 48),
        beta: Math.round(Math.cos(noisePhase * 0.8) * 32),
        gamma: 0,
      },
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      intervalMs: 50,
      timestamp: noiseClockMs,
    });
    renderNoiseFloor();
  }, 50);
});

document.getElementById('sim-tilt-tl')?.addEventListener('click', async () => {
  await ensureVirtualStarted();
  virtualSource.emitMotion({ accelerationIncludingGravity: { x: 4.5, y: 8.6, z: 3.5 } });
});

document.getElementById('sim-tilt-br')?.addEventListener('click', async () => {
  await ensureVirtualStarted();
  virtualSource.emitMotion({ accelerationIncludingGravity: { x: -4.5, y: 8.6, z: -3.5 } });
});

document.getElementById('sim-tilt-zero')?.addEventListener('click', async () => {
  await ensureVirtualStarted();
  virtualSource.emitMotion({ accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } });
});

document.getElementById('sim-hold-recal')?.addEventListener('click', async () => {
  await ensureVirtualStarted();
  const rad = (25 * Math.PI) / 180;
  const g25 = { x: -9.8 * Math.sin(rad), y: 9.8 * Math.cos(rad), z: 0 };
  const steps = Math.max(4, Math.ceil((tuning.autoRecalibrateDelayMs + 200) / 100));
  const baseTs = performance.now();
  virtualSource.emitMotion({
    timestamp: baseTs,
    intervalMs: 16,
    accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
  });
  for (let i = 1; i <= steps; i++) {
    virtualSource.emitMotion({
      timestamp: baseTs + i * 100,
      intervalMs: 100,
      accelerationIncludingGravity: g25,
      rotationRate: { alpha: 0, beta: 5, gamma: 0 },
    });
  }
});

clearLogBtn?.addEventListener('click', clearLogs);
pinnedClearBtn?.addEventListener('click', clearLogs);

pinModeSelect?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<string>>).detail;
  applyPinMode((detail?.proposed || pinModeSelect.value) as PinMode);
});

pinnedModeSelect?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<string>>).detail;
  applyPinMode((detail?.proposed || pinnedModeSelect.value) as PinMode);
});

// En Reve Overlay Controls & Ownership
function wireOverlayDismiss(overlay: EnOverlayEl | null, label: string, kind: OverlayKind): void {
  if (!overlay) return;
  overlay.addEventListener('flip-command', (event) => {
    if (event.detail.command !== 'dismiss') return;
    event.preventDefault();
    let outcome = 'committed';
    if (typeof overlay.hide === 'function') {
      outcome = overlay.hide('close-request');
    } else {
      animateOverlayOut(overlay, kind);
      outcome = 'closing';
    }
    const closing =
      overlay.dataset.closing === 'pending' ||
      overlay.dataset.closing === 'true' ||
      outcome === 'closing';
    if (!closing) {
      queueMicrotask(() => {
        controller?.refreshTargets();
        renderState();
      });
    }
    pushLog({
      kind: 'info',
      type: 'overlay-dismiss',
      summary: `${label} dismiss (${closing ? 'closing' : outcome})`,
      expectedShort: closing || outcome !== 'canceled' ? '→ Closed ✓' : '→ Vetoed by en-change',
      expectedDetail:
        !closing && outcome === 'canceled'
          ? `Expected: En Reve overlay ${label} requested hide('close-request') and an en-change listener canceled dismissal.`
          : `Expected: En Reve overlay ${label} handled flip-command "dismiss" via cancelable hide('close-request') and animated closed.`,
      outcomeStatus: closing || outcome !== 'canceled' ? 'ok' : 'warn',
      raw: { overlay: label, outcome: closing ? 'closing' : outcome },
    });
  });

  overlay.addEventListener('en-change', (event) => {
    if (event.defaultPrevented) return;
    const detail = (event as CustomEvent<EnChangeDetail<boolean>>).detail;
    const isClosing = detail?.previous === true && detail?.proposed === false;
    const isOpening = detail?.previous === false && detail?.proposed === true;
    if (isClosing && !overlay.dataset.closing && !prefersReducedMotion()) {
      event.preventDefault();
      overlay.dataset.closing = 'pending';
      queueMicrotask(() => {
        if (overlay.dataset.closing === 'pending') {
          delete overlay.dataset.closing;
          animateOverlayOut(overlay, kind);
        }
      });
      return;
    }
    if (isOpening) {
      delete overlay.dataset.closing;
      animateOverlayIn(overlay, kind);
    }
    void (overlay.updateComplete ?? Promise.resolve()).then(() => {
      controller?.refreshTargets();
      if (isOpening && overlay.open) {
        raisePinnedDock();
        if (!controller?.getState().activeTarget) {
          controller?.dispatch('next');
        }
      }
      renderState();
    });
  });
}

function requestOverlayClose(overlay: EnOverlayEl | null, kind: OverlayKind): void {
  if (!overlay) return;
  if (typeof overlay.hide === 'function') {
    overlay.hide('close-button');
  } else {
    animateOverlayOut(overlay, kind);
  }
}

openDialogBtn?.addEventListener('click', () => {
  if (!demoDialog) return;
  delete demoDialog.dataset.closing;
  demoDialog.open = true;
  animateOverlayIn(demoDialog, 'dialog');
  if (dialogLiveStatus) dialogLiveStatus.textContent = 'Dialog open — try Flip ↑ (flick top away)';
  void (demoDialog.updateComplete ?? Promise.resolve()).then(() => {
    controller?.refreshTargets();
    raisePinnedDock();
    if (!controller?.getState().activeTarget) {
      controller?.dispatch('next');
    }
    renderState();
  });
});

dialogCloseBtn?.addEventListener('click', () => {
  requestOverlayClose(demoDialog, 'dialog');
});

dialogActionBtn?.addEventListener('click', () => {
  pushLog({
    kind: 'info',
    type: 'dom-click',
    summary: 'Modal Primary Action clicked',
    expectedShort: '→ Handled ✓',
    expectedDetail: 'Expected: Click event fired on #dialog-action-btn inside <en-dialog>.',
    outcomeStatus: 'ok',
    raw: { target: 'dialog-action-btn' },
  });
});

demoPopover?.addEventListener('en-change', (event) => {
  if (event.defaultPrevented) return;
  const detail = (event as CustomEvent<EnChangeDetail<boolean>>).detail;
  const next = Boolean(detail?.proposed);
  if (popoverLiveStatus) {
    popoverLiveStatus.textContent = next
      ? 'Popover open — try Flip ↑ (flick top away)'
      : 'Waiting for gesture…';
  }
});

popoverDismissBtn?.addEventListener('click', () => {
  requestOverlayClose(demoPopover, 'popover');
});

for (const closeBtn of document.querySelectorAll<HTMLElement>('[data-close-drawer]')) {
  closeBtn.addEventListener('click', () => {
    const id = closeBtn.dataset.closeDrawer;
    const drawer = id ? (document.getElementById(id) as EnOverlayEl | null) : null;
    requestOverlayClose(drawer, 'drawer');
  });
}

wireOverlayDismiss(demoDialog, '#demo-dialog', 'dialog');
wireOverlayDismiss(calibrationDialog, '#calibration-dialog', 'dialog');
wireOverlayDismiss(demoPopover, '#demo-popover', 'popover');
for (const entry of Object.values(edgeDrawers)) {
  wireOverlayDismiss(entry.el, `#${entry.id}`, 'drawer');
}

function startCalibrationSession(): void {
  calibrationSession = createCalibrationSession({
    lightSampleCount: 3,
    deepSampleCount: 2,
    requireReturn: tuning.requireReturn,
  });
  renderCalibrationUI(calibrationSession.getProgress());
}

calibrateBtn?.addEventListener('click', () => {
  if (!calibrationDialog) return;
  delete calibrationDialog.dataset.closing;
  startCalibrationSession();
  calibrationDialog.open = true;
  animateOverlayIn(calibrationDialog, 'dialog');
  void (calibrationDialog.updateComplete ?? Promise.resolve()).then(() => {
    controller?.refreshTargets();
    raisePinnedDock();
    renderState();
  });
});

calRestartBtn?.addEventListener('click', () => {
  if (!calibrationSession) {
    startCalibrationSession();
    return;
  }
  renderCalibrationUI(calibrationSession.reset());
});

calCancelBtn?.addEventListener('click', () => {
  requestOverlayClose(calibrationDialog, 'dialog');
});

calSimBtn?.addEventListener('click', () => {
  if (!calibrationSession) return;
  const progress = calibrationSession.getProgress();
  if (progress.phase === 'complete') return;

  const isLight = progress.phase === 'light';
  const peakVel = isLight ? 125 : 320;
  const dt = 16;
  const frames = 9;
  const direction: 'flip-right' | 'flip-left' =
    (progress.lightCount + progress.deepCount) % 2 === 0 ? 'flip-right' : 'flip-left';
  const sign = direction === 'flip-right' ? 1 : -1;

  calSimClockMs += 500;
  const emit = (beta: number) => {
    calSimClockMs += dt;
    const sample: MotionSample = {
      acceleration: { x: 0, y: 0, z: 0 },
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      rotationRate: { alpha: 0, beta, gamma: 0 },
      intervalMs: dt,
      timestamp: calSimClockMs,
    };
    const next = calibrationSession?.pushMotion(sample);
    if (next) renderCalibrationUI(next);
  };

  for (let i = 0; i < frames; i++) {
    emit(sign * peakVel);
  }
  emit(0);
  if (tuning.requireReturn) {
    for (let i = 0; i < 3; i++) {
      emit(-sign * Math.max(45, peakVel * 0.5));
    }
  }
  for (let i = 0; i < 5; i++) {
    emit(0);
  }
});

calApplyBtn?.addEventListener('click', () => {
  const result = calibrationSession?.getProgress().result;
  if (!result) return;
  tuning.flipVelocityDegPerSec = result.thresholds.flipVelocityDegPerSec;
  tuning.flipMaxVelocityDegPerSec = result.thresholds.flipMaxVelocityDegPerSec;
  tuning.flipMinAngleDeg = result.thresholds.flipMinAngleDeg;
  tuning.flipMaxAngleDeg = result.thresholds.flipMaxAngleDeg;
  tuning.drawerMagnitudeThreshold = result.drawerMagnitudeThreshold;
  saveCalibration({
    flipVelocityDegPerSec: tuning.flipVelocityDegPerSec,
    flipMaxVelocityDegPerSec: tuning.flipMaxVelocityDegPerSec,
    flipMinAngleDeg: tuning.flipMinAngleDeg,
    flipMaxAngleDeg: tuning.flipMaxAngleDeg,
    drawerMagnitudeThreshold: tuning.drawerMagnitudeThreshold,
  });
  syncTuningUI();
  scheduleRebuildFromTuning();
  pushLog({
    kind: 'info',
    type: 'calibration',
    summary: `floor=${tuning.flipVelocityDegPerSec}°/s·${tuning.flipMinAngleDeg}° drawer≥${Math.round(tuning.drawerMagnitudeThreshold * 100)}%`,
    expectedShort: result.separationQuality === 'good' ? '→ Saved (good) ✓' : '→ Saved (narrow)',
    expectedDetail: `Expected: Applied guided calibration and persisted to localStorage.`,
    outcomeStatus: result.separationQuality === 'good' ? 'ok' : 'warn',
    raw: {
      thresholds: result.thresholds,
      drawerMagnitudeThreshold: result.drawerMagnitudeThreshold,
      separationQuality: result.separationQuality,
    },
  });
  requestOverlayClose(calibrationDialog, 'dialog');
});

// Scalar-gated directional edge drawers
document.body.addEventListener('flip-command', (event) => {
  if (event.defaultPrevented || getActiveOverlayDescription() !== null) {
    return;
  }
  const gesture = event.detail.sourceGesture;
  if (!isFlipDirectionGesture(gesture)) {
    return;
  }
  if (gesture.magnitude < tuning.drawerMagnitudeThreshold) {
    return;
  }
  event.preventDefault();
  const entry = edgeDrawers[gesture.type];
  openEdgeDrawer(gesture.type, gesture);
  pushLog({
    kind: 'info',
    type: 'edge-drawer',
    summary: `${entry.label} (${Math.round(gesture.magnitude * 100)}%)`,
    expectedShort: `→ Opened ${entry.id}, canceled ${event.detail.command} ✓`,
    expectedDetail: `Expected: Large ${gesture.type} (mag ${Math.round(gesture.magnitude * 100)}% ≥ ${Math.round(tuning.drawerMagnitudeThreshold * 100)}%) called preventDefault() to cancel "${event.detail.command}" and opened #${entry.id}.`,
    outcomeStatus: 'ok',
    raw: {
      drawer: entry.id,
      canceledCommand: event.detail.command,
      threshold: tuning.drawerMagnitudeThreshold,
      magnitude: gesture.magnitude,
      peakVelocityDegPerSec: gesture.peakVelocityDegPerSec,
      angleDeg: gesture.angleDeg,
      durationMs: gesture.durationMs,
    },
  });
});

// Optional consumer pattern: loop <en-select> options on flip-activate
function findEnSelect(target: EventTarget | null): EnSelectEl | null {
  let node: Node | null = target instanceof Node ? target : null;
  while (node) {
    if (node instanceof HTMLElement && node.tagName === 'EN-SELECT') {
      return node as EnSelectEl;
    }
    node = node.parentNode ?? getShadowHost(node);
  }
  return null;
}

document.body.addEventListener('flip-activate', (event) => {
  const host = findEnSelect(event.detail.target.element);
  if (!host) return;
  const options = Array.from(host.querySelectorAll('en-select-option')).filter(
    (opt) => !opt.hasAttribute('disabled'),
  ) as Array<HTMLElement & { value?: string }>;
  if (options.length === 0) return;

  event.preventDefault();
  const previous = host.value;
  const currentIdx = options.findIndex(
    (opt) => (opt.getAttribute('value') ?? opt.value) === previous,
  );
  const nextIdx = (currentIdx + 1) % options.length;
  const nextOpt = options[nextIdx];
  const nextVal = nextOpt?.getAttribute('value') ?? nextOpt?.value ?? '';
  host.value = nextVal;
  host.dispatchEvent(
    new CustomEvent<EnChangeDetail<string>>('en-change', {
      detail: { previous, proposed: nextVal, reason: 'keyboard' },
      bubbles: true,
      composed: true,
    }),
  );
  pushLog({
    kind: 'info',
    type: 'select-cycle',
    summary: `${host.id || 'en-select'} → "${nextOpt?.textContent?.trim() ?? nextVal}"`,
    expectedShort: `→ Option ${nextIdx + 1}/${options.length} ✓`,
    expectedDetail: `Expected: App-level flip-activate handler prevented synthetic click() on <en-select> and looped to "${nextOpt?.textContent?.trim() ?? nextVal}" (${nextVal}).`,
    outcomeStatus: 'ok',
    raw: { id: host.id || null, index: nextIdx, previous, proposed: nextVal },
  });
});

for (const card of document.querySelectorAll<HTMLElement>('[data-card]')) {
  let count = 0;
  card.addEventListener('click', () => {
    count += 1;
    const label = card.dataset.card ?? 'Card';
    const small = card.querySelector('small');
    if (small) small.textContent = `Activated ${count}×`;
    pushLog({
      kind: 'info',
      type: 'dom-click',
      summary: `${label} (${count}×)`,
      expectedShort: '→ Handled ✓',
      expectedDetail: `Expected: Click event fired on tile "${label}".`,
      outcomeStatus: 'ok',
      raw: { target: label, count },
    });
  });
}

syncTuningUI();
mountController('cycle', 'optional', true);
pushLog({
  kind: 'info',
  type: 'ready',
  summary: 'Ready — flip-arch theme',
  expectedShort: '→ Use Sim or IMU',
  expectedDetail: `Expected: En Reve UI with flip-arch sharp light/dark theme. Drawers require ≥ ${Math.round(tuning.drawerMagnitudeThreshold * 100)}% flip.`,
  outcomeStatus: 'info',
  raw: {
    version: '0.1.0',
    theme: 'flip-arch',
    drawerMagnitudeThreshold: tuning.drawerMagnitudeThreshold,
    requireReturn: tuning.requireReturn,
  },
});
