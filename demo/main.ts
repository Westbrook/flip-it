import {
  type ClutchMode,
  createBrowserSensorSource,
  createFlipIt,
  type DiscreteGestureType,
  detectCapabilities,
  type FlipController,
  type FlipDirectionGestureEvent,
  type FlipDirectionGestureType,
  type MotionSample,
  type NavigationMode,
  type SensorSource,
  type SensorSourceHandlers,
} from '../src/index.js';
import { createVirtualSensorSource } from '../src/testing.js';

/**
 * Custom Web Component inside an open Shadow DOM that intercepts
 * bubbling, composed `flip-command` events and scales its step size
 * using `sourceGesture.magnitude`.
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
          background: #0f172a;
          border: 1px solid #334155;
          border-radius: 12px;
          padding: 10px 12px;
        }
        .head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          font-size: 0.82rem;
          margin-bottom: 6px;
        }
        .mode-pill {
          font-size: 0.68rem;
          padding: 2px 7px;
          border-radius: 999px;
          border: 1px solid #334155;
          color: #94a3b8;
        }
        .mode-pill[data-scrubbing="true"] {
          color: #082f49;
          background: #a78bfa;
          border-color: #a78bfa;
          font-weight: 600;
        }
        input[type="range"] {
          width: 100%;
          accent-color: #38bdf8;
        }
        input[data-flip-active="true"] {
          outline: 3px solid #38bdf8;
          outline-offset: 4px;
          border-radius: 6px;
        }
        input[data-flip-active="true"][data-scrubbing="true"] {
          outline-color: #a78bfa;
          accent-color: #a78bfa;
        }
        small {
          display: block;
          color: #94a3b8;
          font-size: 0.72rem;
          margin-top: 4px;
        }
      </style>
      <div class="wrap">
        <div class="head">
          <span>Volume <span id="mode" class="mode-pill" data-scrubbing="false">Navigate</span></span>
          <strong id="val">${this.value}%</strong>
        </div>
        <input id="range" type="range" min="0" max="100" value="${this.value}" aria-label="Shadow volume slider" />
        <small id="hint">Flip ←/→ navigates past freely. Activate (flip ↓ / double-tap) to toggle scrub mode.</small>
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
  flipMaxVelocityDegPerSec: 320,
  flipMinAngleDeg: 10,
  flipMaxAngleDeg: 50,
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
  drawerMagnitudeThreshold: 0.85,
  scrollIntoView: true,
};

const SLIDER_META: Array<{ key: keyof TuningState; format: (v: number) => string }> = [
  { key: 'flipVelocityDegPerSec', format: (v) => `${v}°/s` },
  { key: 'flipMaxVelocityDegPerSec', format: (v) => `${v}°/s` },
  { key: 'flipMinAngleDeg', format: (v) => `${v}°` },
  { key: 'flipMaxAngleDeg', format: (v) => `${v}°` },
  { key: 'peakCaptureWindowMs', format: (v) => `${v} ms` },
  { key: 'flipCooldownMs', format: (v) => `${v} ms` },
  { key: 'returnWindowMs', format: (v) => `${v} ms` },
  { key: 'axisDominanceRatio', format: (v) => (v <= 1 ? 'off (1.00×)' : `${v.toFixed(2)}×`) },
  { key: 'backTapImpulseMps2', format: (v) => `${v.toFixed(1)} m/s²` },
  { key: 'backTapMaxImpulseMps2', format: (v) => `${v.toFixed(1)} m/s²` },
  { key: 'backTapMaxRotationDegPerSec', format: (v) => `${v}°/s` },
  { key: 'doubleTapWindowMs', format: (v) => `${v} ms` },
  { key: 'tiltDeadzoneDeg', format: (v) => `${v}°` },
  { key: 'tiltMaxAngleDeg', format: (v) => `${v}°` },
  {
    key: 'autoRecalibrateDelayMs',
    format: (v) => (v === 0 ? 'off' : `${v} ms`),
  },
  { key: 'autoRecalibrateVelocityDegPerSec', format: (v) => `${v}°/s` },
  { key: 'autoRecalibrateRadiusDeg', format: (v) => `${v.toFixed(1)}°` },
  { key: 'holdDelayMs', format: (v) => `${v} ms` },
  { key: 'scrollStepPx', format: (v) => `${v} px` },
  { key: 'watchdogTimeoutMs', format: (v) => (v === 0 ? 'off' : `${v} ms`) },
  { key: 'drawerMagnitudeThreshold', format: (v) => `${Math.round(v * 100)}%` },
];

const statusLine = document.getElementById('status-line');
const capBadges = document.getElementById('capability-badges');
const enableBtn = document.getElementById('enable-btn');
const recalibrateBtn = document.getElementById('recalibrate-btn');
const stopBtn = document.getElementById('stop-btn');
const sourceToggleBtn = document.getElementById('source-toggle-btn');
const modeSelect = document.getElementById('mode-select') as HTMLSelectElement | null;
const clutchSelect = document.getElementById('clutch-select') as HTMLSelectElement | null;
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
const barMag = document.getElementById('bar-mag');
const barAngle = document.getElementById('bar-angle');
const barVel = document.getElementById('bar-vel');
const badgeStatus = document.getElementById('badge-status');
const badgeClutch = document.getElementById('badge-clutch');
const badgeHand = document.getElementById('badge-hand');
const badgeGyro = document.getElementById('badge-gyro');
const badgeRecal = document.getElementById('badge-recal');
const badgeTarget = document.getElementById('badge-target');
const badgeLayer = document.getElementById('badge-layer');
const logEl = document.getElementById('event-log');
const clearLogBtn = document.getElementById('clear-log-btn');
const pinModeSelect = document.getElementById('pin-mode-select') as HTMLSelectElement | null;
const pinnedDock = document.getElementById('pinned-dock') as
  | (HTMLElement & { showPopover?: () => void; hidePopover?: () => void })
  | null;
const pinnedBarTitle = document.getElementById('pinned-bar-title');
const pinnedModeSelect = document.getElementById('pinned-mode-select') as HTMLSelectElement | null;
const pinnedClearBtn = document.getElementById('pinned-clear-btn');
const pinnedContent = document.getElementById('pinned-content');
const simClutchBtn = document.getElementById('sim-clutch-btn');
const openDialogBtn = document.getElementById('open-dialog-btn');
const demoDialog = document.getElementById('demo-dialog') as HTMLDialogElement | null;
const demoPopover = document.getElementById('demo-popover') as
  | (HTMLElement & { matches: (sel: string) => boolean })
  | null;
const dialogCloseBtn = document.getElementById('dialog-close-btn');
const dialogActionBtn = document.getElementById('dialog-action-btn');
const dialogLiveStatus = document.getElementById('dialog-live-status');
const popoverLiveStatus = document.getElementById('popover-live-status');

type PopoverEl = HTMLElement & {
  matches: (sel: string) => boolean;
  showPopover?: () => void;
  hidePopover?: () => void;
};

interface EdgeDrawerEntry {
  readonly id: string;
  readonly label: string;
  readonly el: PopoverEl | null;
  readonly metaEl: HTMLElement | null;
}

const edgeDrawers: Record<FlipDirectionGestureType, EdgeDrawerEntry> = {
  'flip-left': {
    id: 'drawer-right',
    label: 'Right Drawer',
    el: document.getElementById('drawer-right') as PopoverEl | null,
    metaEl: document.getElementById('drawer-right-meta'),
  },
  'flip-right': {
    id: 'drawer-left',
    label: 'Left Drawer',
    el: document.getElementById('drawer-left') as PopoverEl | null,
    metaEl: document.getElementById('drawer-left-meta'),
  },
  'flip-up': {
    id: 'drawer-down',
    label: 'Bottom Drawer',
    el: document.getElementById('drawer-down') as PopoverEl | null,
    metaEl: document.getElementById('drawer-down-meta'),
  },
  'flip-down': {
    id: 'drawer-up',
    label: 'Top Drawer',
    el: document.getElementById('drawer-up') as PopoverEl | null,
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

function isPopoverElOpen(el: PopoverEl | null): boolean {
  if (!el) return false;
  try {
    return el.matches(':popover-open');
  } catch {
    return false;
  }
}

function openEdgeDrawer(
  direction: FlipDirectionGestureType,
  gesture: FlipDirectionGestureEvent,
): void {
  const entry = edgeDrawers[direction];
  if (!entry.el) return;
  if (entry.metaEl) {
    entry.metaEl.textContent = `mag=${Math.round(gesture.magnitude * 100)}% · peak=${Math.round(gesture.peakVelocityDegPerSec)}°/s · angle=${gesture.angleDeg.toFixed(1)}° · ${Math.round(gesture.durationMs)} ms`;
  }
  try {
    entry.el.showPopover?.();
  } catch {
    // Ignore if already open or unsupported
  }
}

function setOverlayLiveStatus(text: string): void {
  if (demoDialog?.hasAttribute('open') && dialogLiveStatus) {
    dialogLiveStatus.textContent = text;
  }
  if (isPopoverCurrentlyOpen() && popoverLiveStatus) {
    popoverLiveStatus.textContent = text;
  }
}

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
    .map(
      ([label, ok]) =>
        `<span class="badge ${ok ? 'ok' : label === 'requestPermission' ? 'warn' : ''}">${label}: ${ok ? 'yes' : 'no'}</span>`,
    )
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

function isPopoverCurrentlyOpen(): boolean {
  return isPopoverElOpen(demoPopover);
}

function getActiveOverlayDescription(): string | null {
  if (demoDialog?.hasAttribute('open')) return '<dialog #demo-dialog>';
  if (isPopoverCurrentlyOpen()) return '<div #demo-popover>';
  for (const entry of Object.values(edgeDrawers)) {
    if (isPopoverElOpen(entry.el)) return `<div #${entry.id}>`;
  }
  return null;
}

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
  typeEl.className = `log-type ${entry.kind}`;
  typeEl.textContent = entry.type;

  const textEl = document.createElement('span');
  textEl.className = 'log-summary-text';
  textEl.textContent = entry.summary;

  const pillEl = document.createElement('span');
  pillEl.className = `log-expected-pill ${entry.outcomeStatus}`;
  pillEl.textContent = entry.expectedShort;

  summary.append(timeEl, typeEl, textEl, pillEl);

  const body = document.createElement('div');
  body.className = 'log-body';

  const expWrap = document.createElement('div');
  const expLabel = document.createElement('div');
  expLabel.className = 'log-section-label';
  expLabel.textContent = 'Expected Page Response & Verification';
  const expBox = document.createElement('div');
  expBox.className = 'log-expected-box';
  expBox.textContent = entry.expectedDetail;
  expWrap.append(expLabel, expBox);

  const rawWrap = document.createElement('div');
  const rawLabel = document.createElement('div');
  rawLabel.className = 'log-section-label';
  rawLabel.textContent = 'Raw Event Detail';
  const rawPre = document.createElement('pre');
  rawPre.className = 'log-raw';
  rawPre.textContent = JSON.stringify(entry.raw, null, 2);
  rawWrap.append(rawLabel, rawPre);

  body.append(expWrap, rawWrap);
  details.append(summary, body);
  return details;
}

function renderPinnedDock(): void {
  if (!pinnedContent || pinMode === 'off') return;
  const openIds = new Set<string>();
  for (const openItem of pinnedContent.querySelectorAll<HTMLDetailsElement>('details[open]')) {
    if (openItem.dataset.logId) openIds.add(openItem.dataset.logId);
  }
  pinnedContent.innerHTML = '';

  if (logEntries.length === 0) {
    const empty = document.createElement('div');
    empty.style.fontSize = '0.74rem';
    empty.style.color = 'var(--muted)';
    empty.textContent = 'No events yet — flip, tap, or run a simulator action.';
    pinnedContent.append(empty);
    return;
  }

  if (pinMode === 'toast') {
    const latest = logEntries[0];
    if (latest) {
      pinnedContent.append(createLogItemElement(latest, openIds.has(String(latest.id))));
    }
    return;
  }

  const list = document.createElement('div');
  list.className = 'pinned-drawer-list';
  for (const entry of logEntries) {
    list.append(createLogItemElement(entry, openIds.has(String(entry.id))));
  }
  pinnedContent.append(list);
}

function pushLog(entry: Omit<LogEntry, 'id' | 'time'>): void {
  const full: LogEntry = {
    id: ++logSeq,
    time: new Date().toLocaleTimeString([], { hour12: false }),
    ...entry,
  };
  logEntries.unshift(full);
  while (logEntries.length > 40) {
    logEntries.pop();
  }

  if (logEl) {
    logEl.prepend(createLogItemElement(full));
    while (logEl.childElementCount > 40) {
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
  for (const { key, format } of SLIDER_META) {
    const input = document.getElementById(`tune-${key}`) as HTMLInputElement | null;
    const out = document.getElementById(`val-${key}`);
    const val = tuning[key];
    if (typeof val === 'number') {
      if (input) input.value = String(val);
      if (out) out.textContent = format(val);
    }
  }
  const setCheck = (id: string, val: boolean) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.checked = val;
  };
  setCheck('tune-requireReturn', tuning.requireReturn);
  setCheck('tune-autoRecalibrateWhileClutched', tuning.autoRecalibrateWhileClutched);
  setCheck('tune-viewportOnly', tuning.viewportOnly);
  setCheck('tune-tiltScroll', tuning.tiltScroll);
  setCheck('tune-haptics', tuning.haptics);
  setCheck('tune-pauseOnHidden', tuning.pauseOnHidden);
  setCheck('tune-dispatchDomEvents', tuning.dispatchDomEvents);
  setCheck('tune-preferGenericSensors', tuning.preferGenericSensors);
  setCheck('tune-scrollIntoView', tuning.scrollIntoView);

  const focusSel = document.getElementById('tune-focusStrategy') as HTMLSelectElement | null;
  if (focusSel) focusSel.value = tuning.focusStrategy;
}

function renderState(): void {
  if (!controller) return;
  const s = controller.getState();
  if (badgeStatus) {
    badgeStatus.textContent = `status: ${s.status}`;
    badgeStatus.className = `badge ${s.status === 'active' ? 'ok' : s.status === 'error' ? 'err' : s.status === 'degraded' ? 'warn' : ''}`;
  }
  if (badgeClutch) {
    badgeClutch.textContent = `clutch: ${s.clutched ? 'ON' : 'off'}`;
    badgeClutch.className = `badge ${s.clutched ? 'ok' : ''}`;
  }
  if (badgeHand) badgeHand.textContent = `hand: ${s.handedness}`;
  if (badgeGyro) {
    badgeGyro.textContent = `gyro: ${s.degradedGyro ? 'degraded' : 'ok'}`;
    badgeGyro.className = `badge ${s.degradedGyro ? 'warn' : 'ok'}`;
  }
  if (badgeTarget) {
    badgeTarget.textContent = `target: ${s.activeTarget ? `${s.activeTarget.label} (${s.activeRegionId})` : 'none'}`;
  }
  if (badgeLayer) {
    const overlay = getActiveOverlayDescription();
    badgeLayer.textContent = `layer: ${overlay ?? 'none'}`;
    badgeLayer.className = overlay ? 'badge ok' : 'badge';
  }
}

function flashRecalBadge(reason: 'manual' | 'auto' | 'clutch'): void {
  if (!badgeRecal) return;
  badgeRecal.textContent = `recal: ${reason}`;
  badgeRecal.className = 'badge pulse';
  if (recalFlashTimer !== null) clearTimeout(recalFlashTimer);
  recalFlashTimer = setTimeout(() => {
    recalFlashTimer = null;
    if (badgeRecal) badgeRecal.className = 'badge ok';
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
  const reqPerm = inner.requestPermission?.bind(inner);
  return {
    ...(reqPerm ? { requestPermission: reqPerm } : {}),
    start(handlers: SensorSourceHandlers) {
      return inner.start({
        ...handlers,
        onMotion(sample) {
          scheduleRawTelemetry(sample);
          handlers.onMotion(sample);
        },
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
        const px = g.tiltX * 44;
        const py = g.tiltY * 44;
        tiltDot.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
      }
      if (mDur) {
        mDur.textContent = `tilt · (${g.tiltX.toFixed(2)}, ${g.tiltY.toFixed(2)})`;
      }
      return;
    }

    if (mGesture) mGesture.textContent = g.type;
    if (mMag) mMag.textContent = `${Math.round(g.magnitude * 100)}%`;
    if (barMag) barMag.style.width = `${Math.round(g.magnitude * 100)}%`;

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
      if (barAngle) barAngle.style.width = `${Math.min(100, Math.round((g.angleDeg / 55) * 100))}%`;
      if (mVel) mVel.textContent = `${Math.round(g.peakVelocityDegPerSec)} deg/s`;
      if (barVel)
        barVel.style.width = `${Math.min(100, Math.round((g.peakVelocityDegPerSec / 350) * 100))}%`;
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
      if (barAngle) barAngle.style.width = '0%';
      if (mVel) mVel.textContent = `${g.peakImpulseMps2.toFixed(1)} m/s²`;
      if (barVel)
        barVel.style.width = `${Math.min(100, Math.round((g.peakImpulseMps2 / 15) * 100))}%`;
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

    // Defer verification one microtask so FlipItController finishes executing the default command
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
            : `Expected: Close ${beforeOverlay}. Observed: Overlay remained open! Check dismissCurrent() or dialog/popover listeners.`;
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
      (modeSelect?.value as NavigationMode) ?? 'cycle',
      (clutchSelect?.value as ClutchMode) ?? 'optional',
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

for (const { key, format } of SLIDER_META) {
  const input = document.getElementById(`tune-${key}`) as HTMLInputElement | null;
  const out = document.getElementById(`val-${key}`);
  input?.addEventListener('input', () => {
    const val = Number(input.value);
    (tuning as unknown as Record<string, number | boolean | string>)[key] = val;
    if (out) out.textContent = format(val);
    if (key !== 'drawerMagnitudeThreshold') {
      scheduleRebuildFromTuning();
    }
  });
}

const checkboxBindings: Array<{ id: string; key: keyof TuningState }> = [
  { id: 'tune-requireReturn', key: 'requireReturn' },
  { id: 'tune-autoRecalibrateWhileClutched', key: 'autoRecalibrateWhileClutched' },
  { id: 'tune-viewportOnly', key: 'viewportOnly' },
  { id: 'tune-tiltScroll', key: 'tiltScroll' },
  { id: 'tune-haptics', key: 'haptics' },
  { id: 'tune-pauseOnHidden', key: 'pauseOnHidden' },
  { id: 'tune-dispatchDomEvents', key: 'dispatchDomEvents' },
  { id: 'tune-preferGenericSensors', key: 'preferGenericSensors' },
];

for (const { id, key } of checkboxBindings) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  el?.addEventListener('change', () => {
    (tuning as unknown as Record<string, number | boolean | string>)[key] = el.checked;
    scheduleRebuildFromTuning();
  });
}

const scrollIntoViewCheckbox = document.getElementById(
  'tune-scrollIntoView',
) as HTMLInputElement | null;
scrollIntoViewCheckbox?.addEventListener('change', () => {
  tuning.scrollIntoView = scrollIntoViewCheckbox.checked;
});

const focusStrategySelect = document.getElementById(
  'tune-focusStrategy',
) as HTMLSelectElement | null;
focusStrategySelect?.addEventListener('change', () => {
  tuning.focusStrategy = focusStrategySelect.value as 'attribute' | 'native-focus';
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
      (modeSelect?.value as NavigationMode) ?? 'cycle',
      (clutchSelect?.value as ClutchMode) ?? 'optional',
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
    (modeSelect?.value as NavigationMode) ?? 'cycle',
    (clutchSelect?.value as ClutchMode) ?? 'optional',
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
      (modeSelect?.value as NavigationMode) ?? 'cycle',
      (clutchSelect?.value as ClutchMode) ?? 'optional',
      false,
    );
    if (statusLine) statusLine.textContent = 'Switched to hardware IMU (tap Enable Motion)';
  } else {
    await ensureVirtualStarted();
  }
});

modeSelect?.addEventListener('change', () => {
  const nextMode = modeSelect.value as NavigationMode;
  queueMicrotask(() => {
    void rebuildPreservingTarget(
      nextMode,
      (clutchSelect?.value as ClutchMode) ?? 'optional',
      useVirtual,
    );
  });
});

clutchSelect?.addEventListener('change', () => {
  const nextClutch = clutchSelect.value as ClutchMode;
  queueMicrotask(() => {
    void rebuildPreservingTarget(
      (modeSelect?.value as NavigationMode) ?? 'cycle',
      nextClutch,
      useVirtual,
    );
  });
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-sim]')) {
  btn.addEventListener('click', async () => {
    await ensureVirtualStarted();
    const gesture = btn.dataset.sim as DiscreteGestureType | undefined;
    const magnitude = Number(btn.dataset.mag ?? 0.5);
    if (!gesture) return;
    virtualSource.simulateGesture(gesture, { magnitude });
    if (
      tuning.requireReturn &&
      (gesture === 'flip-left' ||
        gesture === 'flip-right' ||
        gesture === 'flip-up' ||
        gesture === 'flip-down')
    ) {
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
        virtualSource.emitMotion({
          rotationRate,
          accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
          intervalMs: 16,
        });
      }
      virtualSource.emitMotion({
        rotationRate: { alpha: 0, beta: 0, gamma: 0 },
        accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        intervalMs: 16,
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
  // Emit a 25° shifted posture held steady past autoRecalibrateDelayMs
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

pinModeSelect?.addEventListener('change', () => {
  applyPinMode(pinModeSelect.value as PinMode);
});

pinnedModeSelect?.addEventListener('change', () => {
  applyPinMode(pinnedModeSelect.value as PinMode);
});

openDialogBtn?.addEventListener('click', () => {
  demoDialog?.showModal();
  if (dialogLiveStatus) dialogLiveStatus.textContent = 'Dialog open — try Flip ↑ (flick top away)';
  raisePinnedDock();
  controller?.refreshTargets();
  controller?.dispatch('next');
  renderState();
});

demoDialog?.addEventListener('close', () => {
  controller?.refreshTargets();
  renderState();
});

demoPopover?.addEventListener('toggle', (event) => {
  const toggleEv = event as Event & { newState?: string };
  const isOpen = toggleEv.newState === 'open' || isPopoverCurrentlyOpen();
  if (isOpen) {
    if (popoverLiveStatus) {
      popoverLiveStatus.textContent = 'Popover open — try Flip ↑ (flick top away)';
    }
    raisePinnedDock();
    controller?.refreshTargets();
    controller?.dispatch('next');
  } else {
    if (popoverLiveStatus) {
      popoverLiveStatus.textContent = 'Waiting for gesture…';
    }
    controller?.refreshTargets();
  }
  renderState();
});

for (const entry of Object.values(edgeDrawers)) {
  entry.el?.addEventListener('toggle', (event) => {
    const toggleEv = event as Event & { newState?: string };
    const isOpen = toggleEv.newState === 'open' || isPopoverElOpen(entry.el);
    if (isOpen) {
      raisePinnedDock();
      controller?.refreshTargets();
      controller?.dispatch('next');
    } else {
      controller?.refreshTargets();
    }
    renderState();
  });
}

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

document.body.addEventListener('flip-activate', (event) => {
  const el = event.detail.target.element;
  if (!(el instanceof HTMLSelectElement) || el.options.length === 0) {
    return;
  }
  event.preventDefault();
  for (let offset = 1; offset <= el.options.length; offset++) {
    const idx = (el.selectedIndex + offset) % el.options.length;
    const option = el.options[idx];
    if (option && !option.disabled) {
      el.selectedIndex = idx;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      pushLog({
        kind: 'info',
        type: 'select-cycle',
        summary: `${el.id || 'select'} → "${option.text}"`,
        expectedShort: `→ Option ${idx + 1}/${el.options.length} ✓`,
        expectedDetail: `Expected: App-level flip-activate handler prevented synthetic click() on <select> and looped to option "${option.text}" (${option.value}).`,
        outcomeStatus: 'ok',
        raw: { id: el.id || null, index: idx, value: option.value, text: option.text },
      });
      break;
    }
  }
});

dialogCloseBtn?.addEventListener('click', () => {
  demoDialog?.close();
  controller?.refreshTargets();
  renderState();
});

dialogActionBtn?.addEventListener('click', () => {
  pushLog({
    kind: 'info',
    type: 'dom-click',
    summary: 'Modal Primary Action clicked',
    expectedShort: '→ Handled ✓',
    expectedDetail: 'Expected: Native click event fired on #dialog-action-btn inside open dialog.',
    outcomeStatus: 'ok',
    raw: { target: 'dialog-action-btn' },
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
  summary: 'Testbench ready',
  expectedShort: '→ Try Simulator or IMU',
  expectedDetail:
    'Expected: Use Desktop Simulator buttons immediately, or tap Enable Motion on a mobile device. Pin Log to Latest Toast or Full Log to keep outcomes visible while interacting.',
  outcomeStatus: 'info',
  raw: { version: '0.1.0' },
});
