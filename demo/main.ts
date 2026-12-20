import {
  type ClutchMode,
  createBrowserSensorSource,
  createFlipIt,
  type DiscreteGestureType,
  detectCapabilities,
  type FlipController,
  type NavigationMode,
} from '../src/index.js';
import { createVirtualSensorSource } from '../src/testing.js';

/**
 * Custom Web Component inside an open Shadow DOM that intercepts
 * bubbling, composed `flip-command` events and scales its step size
 * using `sourceGesture.magnitude`.
 */
class FlipSliderElement extends HTMLElement {
  private value = Number(this.getAttribute('value') ?? 50);
  private readonly rangeEl: HTMLInputElement;
  private readonly valueEl: HTMLElement;
  private readonly hintEl: HTMLElement;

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
          font-size: 0.82rem;
          margin-bottom: 6px;
        }
        input[type="range"] {
          width: 100%;
          accent-color: #38bdf8;
        }
        input[data-flip-active="true"] {
          outline: 3px solid #a78bfa;
          outline-offset: 4px;
          border-radius: 6px;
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
          <span>Volume (Shadow DOM intercept)</span>
          <strong id="val">${this.value}%</strong>
        </div>
        <input id="range" type="range" min="0" max="100" value="${this.value}" aria-label="Shadow volume slider" />
        <small id="hint">Focus this slider and flip ←/→ to scrub by scalar magnitude (preventDefault claims command).</small>
      </div>
    `;
    const range = shadow.getElementById('range');
    const val = shadow.getElementById('val');
    const hint = shadow.getElementById('hint');
    if (!(range instanceof HTMLInputElement) || !val || !hint) {
      throw new Error('Failed to initialize FlipSliderElement');
    }
    this.rangeEl = range;
    this.valueEl = val;
    this.hintEl = hint;

    this.rangeEl.addEventListener('input', () => {
      this.setValue(Number(this.rangeEl.value));
    });

    this.rangeEl.addEventListener('flip-command', (event) => {
      const { command, sourceGesture } = event.detail;
      if (command !== 'next' && command !== 'prev') return;
      event.preventDefault();
      const mag =
        sourceGesture?.kind === 'discrete' && 'magnitude' in sourceGesture
          ? sourceGesture.magnitude
          : 0.4;
      const step = Math.max(2, Math.round(mag * 30));
      const delta = command === 'next' ? step : -step;
      this.setValue(this.value + delta);
      this.hintEl.textContent = `Claimed ${command} locally (Δ${delta > 0 ? '+' : ''}${delta}% from mag ${Math.round(mag * 100)}%)`;
    });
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

const statusLine = document.getElementById('status-line');
const capBadges = document.getElementById('capability-badges');
const enableBtn = document.getElementById('enable-btn');
const recalibrateBtn = document.getElementById('recalibrate-btn');
const stopBtn = document.getElementById('stop-btn');
const sourceToggleBtn = document.getElementById('source-toggle-btn');
const modeSelect = document.getElementById('mode-select') as HTMLSelectElement | null;
const clutchSelect = document.getElementById('clutch-select') as HTMLSelectElement | null;
const tiltDot = document.getElementById('tilt-dot');
const mGesture = document.getElementById('m-gesture');
const mMag = document.getElementById('m-mag');
const mAngle = document.getElementById('m-angle');
const mVel = document.getElementById('m-vel');
const mDur = document.getElementById('m-dur');
const barMag = document.getElementById('bar-mag');
const barAngle = document.getElementById('bar-angle');
const barVel = document.getElementById('bar-vel');
const badgeStatus = document.getElementById('badge-status');
const badgeClutch = document.getElementById('badge-clutch');
const badgeHand = document.getElementById('badge-hand');
const badgeGyro = document.getElementById('badge-gyro');
const badgeTarget = document.getElementById('badge-target');
const logEl = document.getElementById('event-log');
const clearLogBtn = document.getElementById('clear-log-btn');
const simClutchBtn = document.getElementById('sim-clutch-btn');
const openDialogBtn = document.getElementById('open-dialog-btn');
const demoDialog = document.getElementById('demo-dialog') as HTMLDialogElement | null;
const dialogCloseBtn = document.getElementById('dialog-close-btn');
const dialogActionBtn = document.getElementById('dialog-action-btn');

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

let useVirtual = false;
let simClutched = false;
let virtualSource = createVirtualSensorSource();
let controller: FlipController | null = null;
let lastTilt = { x: 0, y: 0 };

function appendLog(line: string): void {
  if (!logEl) return;
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  const time = new Date().toLocaleTimeString([], { hour12: false });
  entry.textContent = `[${time}] ${line}`;
  logEl.prepend(entry);
  while (logEl.childElementCount > 40) {
    logEl.lastElementChild?.remove();
  }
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
}

function mountController(mode: NavigationMode, clutchMode: ClutchMode, virtual: boolean): void {
  controller?.destroy();
  useVirtual = virtual;
  if (sourceToggleBtn) {
    sourceToggleBtn.textContent = virtual ? 'Use Hardware IMU' : 'Use Virtual Sim';
  }
  virtualSource = createVirtualSensorSource();
  const source = virtual
    ? virtualSource
    : createBrowserSensorSource({ clutch: { mode: clutchMode, holdDelayMs: 140 } });

  controller = createFlipIt({
    source,
    clutch: { mode: clutchMode, holdDelayMs: 140 },
    navigator: { mode, viewportOnly: false },
    watchdogTimeoutMs: virtual ? 0 : 1500,
    haptics: true,
    pauseOnHidden: true,
  });

  controller.addEventListener('flip-statechange', () => renderState());

  controller.addEventListener('flip-error', (e) => {
    appendLog(`flip-error: ${e.detail.code} — ${e.detail.message}`);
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

    if ('angleDeg' in g) {
      if (mAngle) mAngle.textContent = `${g.angleDeg.toFixed(1)}°`;
      if (barAngle) barAngle.style.width = `${Math.min(100, Math.round((g.angleDeg / 55) * 100))}%`;
      if (mVel) mVel.textContent = `${Math.round(g.peakVelocityDegPerSec)} deg/s`;
      if (barVel)
        barVel.style.width = `${Math.min(100, Math.round((g.peakVelocityDegPerSec / 350) * 100))}%`;
      if (mDur) {
        mDur.textContent = `${Math.round(g.durationMs)} ms · (${lastTilt.x.toFixed(2)}, ${lastTilt.y.toFixed(2)})`;
      }
      appendLog(
        `flip-gesture: ${g.type} mag=${g.magnitude.toFixed(2)} angle=${g.angleDeg.toFixed(1)}° vel=${Math.round(g.peakVelocityDegPerSec)}deg/s`,
      );
    } else {
      if (mAngle) mAngle.textContent = '—';
      if (barAngle) barAngle.style.width = '0%';
      if (mVel) mVel.textContent = `${g.peakImpulseMps2.toFixed(1)} m/s²`;
      if (barVel)
        barVel.style.width = `${Math.min(100, Math.round((g.peakImpulseMps2 / 15) * 100))}%`;
      appendLog(
        `flip-gesture: ${g.type} mag=${g.magnitude.toFixed(2)} z=${g.peakImpulseMps2.toFixed(1)}m/s²`,
      );
    }
  });

  controller.addEventListener('flip-command', (e) => {
    const { command, target } = e.detail;
    const status = e.defaultPrevented ? ' (claimed locally)' : '';
    appendLog(`flip-command: ${command} on ${target?.label ?? 'root'}${status}`);
  });

  controller.addEventListener('flip-activate', (e) => {
    appendLog(`flip-activate: ${e.detail.target.label}`);
  });

  controller.addEventListener('flip-targetchange', (e) => {
    appendLog(`flip-targetchange: ${e.detail.current?.label ?? 'none'}`);
    renderState();
  });

  renderState();
}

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
    appendLog(`permission failed: ${perm.error.code}`);
    if (statusLine)
      statusLine.textContent = `Permission (${perm.error.code}): ${perm.error.message}`;
    return;
  }
  const started = await controller.start();
  if (statusLine) {
    statusLine.textContent = started.ok
      ? 'Hardware sensors active — tilt or flip!'
      : `Start failed (${started.error.code}): ${started.error.message}`;
  }
  appendLog(started.ok ? 'hardware sensors started' : `start error: ${started.error.code}`);
  renderState();
});

recalibrateBtn?.addEventListener('click', () => {
  controller?.recalibrate();
  appendLog('recalibrated baseline posture');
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

modeSelect?.addEventListener('change', async () => {
  const wasActive = controller?.getState().status === 'active';
  mountController(
    modeSelect.value as NavigationMode,
    (clutchSelect?.value as ClutchMode) ?? 'optional',
    useVirtual,
  );
  if (wasActive) await controller?.start();
  appendLog(`mode -> ${modeSelect.value}`);
});

clutchSelect?.addEventListener('change', async () => {
  const wasActive = controller?.getState().status === 'active';
  mountController(
    (modeSelect?.value as NavigationMode) ?? 'cycle',
    clutchSelect.value as ClutchMode,
    useVirtual,
  );
  if (wasActive) await controller?.start();
  appendLog(`clutch -> ${clutchSelect.value}`);
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-sim]')) {
  btn.addEventListener('click', async () => {
    await ensureVirtualStarted();
    const gesture = btn.dataset.sim as DiscreteGestureType | undefined;
    const magnitude = Number(btn.dataset.mag ?? 0.5);
    if (!gesture) return;
    virtualSource.simulateGesture(gesture, { magnitude });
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

clearLogBtn?.addEventListener('click', () => {
  if (logEl) logEl.innerHTML = '';
});

openDialogBtn?.addEventListener('click', () => {
  demoDialog?.showModal();
  controller?.refreshTargets();
});

dialogCloseBtn?.addEventListener('click', () => {
  demoDialog?.close();
  controller?.refreshTargets();
});

dialogActionBtn?.addEventListener('click', () => {
  appendLog('dialog primary action clicked');
});

for (const card of document.querySelectorAll<HTMLButtonElement>('[data-card]')) {
  let count = 0;
  card.addEventListener('click', () => {
    count += 1;
    const label = card.dataset.card ?? 'Card';
    const small = card.querySelector('small');
    if (small) small.textContent = `Activated ${count}×`;
    appendLog(`DOM click: ${label} (${count}×)`);
  });
}

mountController('cycle', 'optional', true);
appendLog('Testbench ready — click any Desktop Simulator button or Enable Motion.');
