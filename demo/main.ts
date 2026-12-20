import '@en-reve/elements/define/accordion.js';
import '@en-reve/elements/define/accordion-item.js';
import '@en-reve/elements/define/badge.js';
import '@en-reve/elements/define/button.js';
import '@en-reve/elements/define/button-group.js';
import '@en-reve/elements/define/dialog.js';
import '@en-reve/elements/define/drawer.js';
import '@en-reve/elements/define/popover.js';
import '@en-reve/elements/define/progress-bar.js';
import '@en-reve/elements/define/select.js';
import '@en-reve/elements/define/select-option.js';
import '@en-reve/elements/define/slider.js';
import '@en-reve/elements/define/switch.js';

import {
  type ClutchMode,
  createBrowserSensorSource,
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
type EnOverlayEl = HTMLElement & { open: boolean; hide?: (reason?: string) => string };
type EnChangeDetail<T> = { previous: T; proposed: T; reason: string };
type PinnedDockEl = HTMLElement & { showPopover?: () => void; hidePopover?: () => void };

/**
 * Custom Web Component inside an open Shadow DOM that demonstrates production
 * mode-toggled local interception of bubbling, composed `flip-command` and
 * `flip-activate` events.
 */
class FlipSliderElement extends HTMLElement {
  private value = Number(this.getAttribute('value') ?? 50);
  private scrubbing = false;
  private readonly rangeEl: HTMLInputElement;
  private readonly valueEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly modeEl: HTMLElement;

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
          transition: border-color 180ms cubic-bezier(0.23, 1, 0.32, 1), background-color 180ms cubic-bezier(0.23, 1, 0.32, 1);
        }
        .head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          font-size: 0.875rem;
          font-weight: 600;
          margin-bottom: 10px;
        }
        .mode-pill {
          display: inline-block;
          font-family: var(--en-font-metadata-family, system-ui, sans-serif);
          font-size: 0.68rem;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          padding: 2px 7px;
          border-radius: 0;
          border: 1px solid var(--en-color-line, #d5dbe8);
          background: var(--en-color-surface, #ffffff);
          color: var(--en-color-text-muted, #475569);
          transition: background-color 180ms cubic-bezier(0.23, 1, 0.32, 1), color 180ms cubic-bezier(0.23, 1, 0.32, 1), border-color 180ms cubic-bezier(0.23, 1, 0.32, 1);
        }
        .mode-pill[data-scrubbing="true"] {
          color: var(--en-color-on-action, #ffffff);
          background: var(--en-color-action, #1d4ed8);
          border-color: var(--en-color-action, #1d4ed8);
        }
        input[type="range"] {
          width: 100%;
          accent-color: var(--en-color-action, #1d4ed8);
        }
        input[data-flip-active="true"] {
          outline: 2px solid var(--en-color-focus, #1d4ed8);
          outline-offset: 4px;
        }
        input[data-flip-active="true"][data-scrubbing="true"] {
          outline-color: var(--en-color-action, #1d4ed8);
        }
        small {
          display: block;
          color: var(--en-color-text-muted, #475569);
          font-size: 0.75rem;
          margin-top: 8px;
        }
        @media (prefers-reduced-motion: reduce) {
          .wrap, .mode-pill { transition: none; }
        }
      </style>
      <div class="wrap">
        <div class="head">
          <span>Volume <span id="mode" class="mode-pill" data-scrubbing="false">Navigate</span></span>
          <strong id="val" style="font-variant-numeric: tabular-nums">${this.value}%</strong>
        </div>
        <input id="range" type="range" min="0" max="100" value="${this.value}" aria-label="Shadow volume slider" />
        <small id="hint">Activate to toggle scrub mode.</small>
      </div>
    `;
    const range = shadow.getElementById('range');
    const val = shadow.getElementById('val');
    const hint = shadow.getElementById('hint');
    const mode = shadow.getElementById('mode');
    if (!(range instanceof HTMLInputElement) || !val || !hint || !mode) {
      throw new Error('Failed to initialize FlipSliderElement');
    }
    this.rangeEl = range;
    this.valueEl = val;
    this.hintEl = hint;
    this.modeEl = mode;

    this.rangeEl.addEventListener('input', () => {
      this.setValue(Number(this.rangeEl.value));
    });

    this.rangeEl.addEventListener('flip-activate', (event) => {
      event.preventDefault();
      this.setScrubbing(!this.scrubbing);
    });

    this.rangeEl.addEventListener('flip-command', (event) => {
      if (!this.scrubbing) return;
      const { command, sourceGesture } = event.detail;
      if (command === 'next-region') {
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
      this.setValue(this.value + delta);
      this.hintEl.textContent = `Scrubbed ${delta > 0 ? '+' : ''}${delta}% (mag ${Math.round(mag * 100)}%). Activate or flip ↑ to exit.`;
    });

    const observer = new MutationObserver(() => {
      if (this.scrubbing && this.rangeEl.getAttribute('data-flip-active') !== 'true') {
        this.setScrubbing(false);
      }
    });
    observer.observe(this.rangeEl, { attributes: true, attributeFilter: ['data-flip-active'] });
  }

  private setScrubbing(next: boolean): void {
    this.scrubbing = next;
    this.rangeEl.dataset.scrubbing = String(next);
    this.modeEl.dataset.scrubbing = String(next);
    this.modeEl.textContent = next ? 'Scrubbing' : 'Navigate';
    this.hintEl.textContent = next
      ? 'Scrub mode ON: flip ←/→ to adjust volume. Activate or flip ↑ to exit.'
      : 'Flip ←/→ navigates past freely. Activate (flip ↓ / double-tap) to toggle scrub mode.';
  }

  private setValue(next: number): void {
    this.value = Math.max(0, Math.min(100, next));
    this.rangeEl.value = String(this.value);
    this.valueEl.textContent = `${this.value}%`;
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
  dispatchDomEvents: boolean;
  preferGenericSensors: boolean;
  drawerMagnitudeThreshold: number;
  scrollIntoView: boolean;
}

const DEFAULT_TUNING: TuningState = {
  flipVelocityDegPerSec: 80,
  flipMaxVelocityDegPerSec: 420,
  flipMinAngleDeg: 10,
  flipMaxAngleDeg: 65,
  peakCaptureWindowMs: 160,
  flipCooldownMs: 320,
  requireReturn: false,
  returnWindowMs: 360,
  axisDominanceRatio: 1.3,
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
  dispatchDomEvents: true,
  preferGenericSensors: false,
  drawerMagnitudeThreshold: 0.92,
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
  'drawerMagnitudeThreshold',
];

const SWITCH_KEYS: Array<keyof TuningState> = [
  'requireReturn',
  'autoRecalibrateWhileClutched',
  'viewportOnly',
  'tiltScroll',
  'haptics',
  'pauseOnHidden',
  'dispatchDomEvents',
  'preferGenericSensors',
  'scrollIntoView',
];

const statusLine = document.getElementById('status-line');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const capBadges = document.getElementById('capability-badges');
const enableBtn = document.getElementById('enable-btn');
const recalibrateBtn = document.getElementById('recalibrate-btn');
const stopBtn = document.getElementById('stop-btn');
const sourceToggleBtn = document.getElementById('source-toggle-btn');
const modeSelect = document.getElementById('mode-select') as EnSelectEl | null;
const clutchSelect = document.getElementById('clutch-select') as EnSelectEl | null;
const focusStrategySelect = document.getElementById('tune-focusStrategy') as EnSelectEl | null;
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
const simClutchBtn = document.getElementById('sim-clutch-btn');
const openDialogBtn = document.getElementById('open-dialog-btn');
const demoDialog = document.getElementById('demo-dialog') as EnOverlayEl | null;
const demoPopover = document.getElementById('demo-popover') as EnOverlayEl | null;
const popoverDismissBtn = document.getElementById('popover-dismiss-btn');
const dialogCloseBtn = document.getElementById('dialog-close-btn');
const dialogActionBtn = document.getElementById('dialog-action-btn');
const dialogLiveStatus = document.getElementById('dialog-live-status');
const popoverLiveStatus = document.getElementById('popover-live-status');

type DirectionKey = 'flip-left' | 'flip-right' | 'flip-up' | 'flip-down';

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
  if (entry.metaEl) {
    entry.metaEl.textContent = `mag=${Math.round(gesture.magnitude * 100)}% · peak=${Math.round(gesture.peakVelocityDegPerSec)}°/s · angle=${gesture.angleDeg.toFixed(1)}° · ${Math.round(gesture.durationMs)} ms`;
  }
  entry.el.open = true;
}

function setBadge(el: EnBadgeEl | null, text: string, variant: EnBadgeVariant): void {
  if (!el) return;
  el.textContent = text;
  el.variant = variant;
}

// Theme switcher (paired light/dark En Reve appearance boundary)
function syncThemeButtonLabel(): void {
  if (!themeToggleBtn) return;
  const current = document.documentElement.getAttribute('data-en-appearance') ?? 'light';
  themeToggleBtn.textContent = current === 'dark' ? 'Light Mode' : 'Dark Mode';
}

themeToggleBtn?.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-en-appearance') ?? 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-en-appearance', next);
  syncThemeButtonLabel();
});
syncThemeButtonLabel();

const caps = detectCapabilities();
if (capBadges) {
  const entries: Array<[string, boolean]> = [
    ['https', caps.isSecureContext],
    ['devicemotion', caps.hasDeviceMotion],
    ['deviceorientation', caps.hasDeviceOrientation],
    ['generic-sensors', caps.hasGenericSensors],
    ['requestPermission', caps.requiresPermissionPrompt],
    ['vibrate', caps.hasVibration],
  ];
  capBadges.innerHTML = entries
    .map(([label, ok]) => {
      const variant: EnBadgeVariant = ok
        ? 'success'
        : label === 'requestPermission'
          ? 'warning'
          : 'neutral';
      return `<en-badge variant="${variant}" size="small">${label}: ${ok ? 'yes' : 'no'}</en-badge>`;
    })
    .join('');
}

let tuning: TuningState = { ...DEFAULT_TUNING };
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

function applyPinMode(next: PinMode): void {
  pinMode = next;
  if (pinModeSelect) pinModeSelect.value = next;
  if (pinnedModeSelect) pinnedModeSelect.value = next === 'off' ? 'toast' : next;

  if (!pinnedDock) return;
  if (next === 'off') {
    if (typeof pinnedDock.hidePopover === 'function') {
      try {
        pinnedDock.hidePopover();
      } catch {
        // Ignore if not currently open
      }
    }
    pinnedDock.hidden = true;
    return;
  }

  pinnedDock.hidden = false;
  if (pinnedBarTitle) {
    pinnedBarTitle.textContent =
      next === 'toast' ? 'Latest Event (tap to disclose)' : 'Pinned Full Event Log';
  }
  raisePinnedDock();
  renderPinnedDock();
}

function createLogItemElement(entry: LogEntry, openByDefault = false): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'log-item';
  details.dataset.logId = String(entry.id);
  if (openByDefault) details.open = true;

  const summary = document.createElement('summary');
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

  summary.append(timeEl, typeEl, sumEl, outEl);

  const detailBox = document.createElement('div');
  detailBox.className = 'log-detail';
  const expectedP = document.createElement('p');
  expectedP.style.margin = '0';
  expectedP.textContent = entry.expectedDetail;
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(entry.raw, null, 2);
  detailBox.append(expectedP, pre);

  details.append(summary, detailBox);
  return details;
}

function renderPinnedDock(): void {
  if (!pinnedContent || pinMode === 'off') return;
  if (logEntries.length === 0) {
    pinnedContent.innerHTML =
      '<p class="compact-note" style="padding: 4px 2px">No events yet. Trigger a flip or simulator action.</p>';
    return;
  }
  if (pinMode === 'toast') {
    const latest = logEntries[0];
    if (!latest) return;
    pinnedContent.innerHTML = '';
    pinnedContent.append(createLogItemElement(latest, false));
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'pinned-drawer-list';
  for (const entry of logEntries.slice(0, 40)) {
    wrap.append(createLogItemElement(entry, false));
  }
  pinnedContent.innerHTML = '';
  pinnedContent.append(wrap);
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
    logEl.prepend(createLogItemElement(full, false));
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
          handlers.onMotion(sample);
        },
        onOrientation: handlers.onOrientation,
        onClutch: handlers.onClutch,
        onError: handlers.onError,
      });
    },
    stop() {
      clearScheduledRawTelemetry();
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
        : 'No top-layer modal open -> map to "next-region".',
      'flip-down': 'Map to "activate" on the currently highlighted target.',
      'double-back-tap': 'Map to "activate" on the currently highlighted target.',
      'back-tap': 'Unbound by default (no command expected; gesture telemetry only).',
    };

    if ('angleDeg' in g) {
      if (mAngle) mAngle.textContent = `${g.angleDeg.toFixed(1)}°`;
      if (barAngle) barAngle.value = Math.min(55, g.angleDeg);
      if (mVel) mVel.textContent = `${Math.round(g.peakVelocityDegPerSec)} deg/s`;
      if (barVel) barVel.value = Math.min(350, g.peakVelocityDegPerSec);
      if (mDur) {
        mDur.textContent = `${Math.round(g.durationMs)} ms · (${lastTilt.x.toFixed(2)}, ${lastTilt.y.toFixed(2)})`;
      }
      setOverlayLiveStatus(
        `${g.type} (peak ${Math.round(g.peakVelocityDegPerSec)}°/s, ${g.angleDeg.toFixed(1)}°) → ${g.type === 'flip-up' && overlay ? 'dismiss' : g.type}`,
      );
      pushLog({
        kind: 'gesture',
        type: 'flip-gesture',
        summary: `${g.type} mag=${g.magnitude.toFixed(2)} ${g.angleDeg.toFixed(1)}°`,
        expectedShort:
          g.type === 'flip-up' && overlay
            ? '→ Expect: dismiss'
            : `→ Expect: ${g.type === 'flip-right' ? 'next' : g.type === 'flip-left' ? 'prev' : g.type === 'flip-up' ? 'next-region' : 'activate'}`,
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
      if (barVel) barVel.value = Math.min(350, (g.peakImpulseMps2 / 15) * 350);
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
    if (tuning.scrollIntoView && next) {
      try {
        next.element.scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          behavior: 'smooth',
        });
      } catch {
        next.element.scrollIntoView();
      }
    }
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

resetTuningBtn?.addEventListener('click', () => {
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

enableBtn?.addEventListener('click', async () => {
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

stopBtn?.addEventListener('click', () => {
  controller?.stop();
  if (statusLine) statusLine.textContent = 'Stopped';
  renderState();
});

sourceToggleBtn?.addEventListener('click', async () => {
  if (useVirtual) {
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

for (const btn of document.querySelectorAll<HTMLElement>('[data-sim]')) {
  btn.addEventListener('click', async () => {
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
    if (tuning.requireReturn && isFlip) {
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
      simClockMs += 16;
      virtualSource.emitMotion({
        rotationRate: { alpha: 0, beta: 0, gamma: 0 },
        accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        intervalMs: 16,
        timestamp: simClockMs,
      });
    }
  });
}

simClutchBtn?.addEventListener('click', async () => {
  await ensureVirtualStarted();
  simClutched = !simClutched;
  virtualSource.emitClutch({
    active: simClutched,
    handedness: 'right',
    clientX: 320,
    clientY: 600,
  });
  simClutchBtn.textContent = `Sim Clutch: ${simClutched ? 'ON' : 'OFF'}`;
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
function wireOverlayDismiss(overlay: EnOverlayEl | null, label: string): void {
  if (!overlay) return;
  overlay.addEventListener('flip-command', (event) => {
    if (event.detail.command !== 'dismiss') return;
    event.preventDefault();
    let outcome = 'committed';
    if (typeof overlay.hide === 'function') {
      outcome = overlay.hide('close-request');
    } else {
      overlay.open = false;
    }
    queueMicrotask(() => {
      controller?.refreshTargets();
      renderState();
    });
    pushLog({
      kind: 'info',
      type: 'overlay-dismiss',
      summary: `${label} dismiss (${outcome})`,
      expectedShort: outcome === 'canceled' ? '→ Vetoed by en-change' : '→ Closed ✓',
      expectedDetail:
        outcome === 'canceled'
          ? `Expected: En Reve overlay ${label} requested hide('close-request') and an en-change listener canceled dismissal.`
          : `Expected: En Reve overlay ${label} handled flip-command "dismiss" via cancelable hide('close-request').`,
      outcomeStatus: outcome === 'canceled' ? 'warn' : 'ok',
      raw: { overlay: label, outcome },
    });
  });

  overlay.addEventListener('en-change', (event) => {
    if (event.defaultPrevented) return;
    const detail = (event as CustomEvent<EnChangeDetail<boolean>>).detail;
    const isOpen = typeof detail?.proposed === 'boolean' ? detail.proposed : overlay.open;
    queueMicrotask(() => {
      controller?.refreshTargets();
      if (isOpen && overlay.open) {
        raisePinnedDock();
        controller?.dispatch('next');
      }
      renderState();
    });
  });
}

openDialogBtn?.addEventListener('click', () => {
  if (!demoDialog) return;
  demoDialog.open = true;
  if (dialogLiveStatus) dialogLiveStatus.textContent = 'Dialog open — try Flip ↑ (flick top away)';
  raisePinnedDock();
  queueMicrotask(() => {
    controller?.refreshTargets();
    controller?.dispatch('next');
    renderState();
  });
});

dialogCloseBtn?.addEventListener('click', () => {
  if (demoDialog) demoDialog.open = false;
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
  if (demoPopover) demoPopover.open = false;
});

for (const closeBtn of document.querySelectorAll<HTMLElement>('[data-close-drawer]')) {
  closeBtn.addEventListener('click', () => {
    const id = closeBtn.dataset.closeDrawer;
    const drawer = id ? (document.getElementById(id) as EnOverlayEl | null) : null;
    if (drawer) drawer.open = false;
  });
}

wireOverlayDismiss(demoDialog, '#demo-dialog');
wireOverlayDismiss(demoPopover, '#demo-popover');
for (const entry of Object.values(edgeDrawers)) {
  wireOverlayDismiss(entry.el, `#${entry.id}`);
}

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

for (const card of document.querySelectorAll<HTMLButtonElement>('[data-card]')) {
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
      expectedDetail: `Expected: Native click fired on card "${label}".`,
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
  expectedDetail:
    'Expected: En Reve UI with flip-arch sharp light/dark theme. Drawers require ≥ 92% flip.',
  outcomeStatus: 'info',
  raw: {
    version: '0.1.0',
    theme: 'flip-arch',
    drawerMagnitudeThreshold: tuning.drawerMagnitudeThreshold,
  },
});
