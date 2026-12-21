// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlipIt } from '../src/index.js';
import { createVirtualSensorSource } from '../src/testing.js';
import type { FlipCommandDetail, FlipDirectionGestureEvent } from '../src/types.js';

describe('flip-it end-to-end integration (unmocked)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recognizes sequential opposite flips through real rebound-lock', async () => {
    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
    });
    const seen: string[] = [];
    controller.addEventListener('flip-gesture', (event) => {
      if (event.detail.kind === 'discrete') {
        seen.push(event.detail.type);
      }
    });

    await controller.start();
    source.simulateGesture('flip-right', { magnitude: 0.6 });
    source.simulateGesture('flip-left', { magnitude: 0.6 });
    source.simulateGesture('flip-up', { magnitude: 0.6 });
    source.simulateGesture('flip-down', { magnitude: 0.6 });

    expect(seen).toEqual(['flip-right', 'flip-left', 'flip-up', 'flip-down']);
    controller.destroy();
  });

  it('differentiates small and large flip scalars monotonically', async () => {
    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
    });
    const flips: FlipDirectionGestureEvent[] = [];
    controller.addEventListener('flip-gesture', (event) => {
      const g = event.detail;
      if (g.kind === 'discrete' && g.type.startsWith('flip-')) {
        flips.push(g as FlipDirectionGestureEvent);
      }
    });

    await controller.start();
    source.simulateGesture('flip-right', { magnitude: 0.15 });
    source.simulateGesture('flip-right', { magnitude: 0.9 });

    expect(flips).toHaveLength(2);
    const small = flips[0];
    const large = flips[1];
    expect(small).toBeDefined();
    expect(large).toBeDefined();
    if (!small || !large) {
      throw new Error('Expected both small and large flip events');
    }

    expect(small.magnitude).toBeLessThan(0.45);
    expect(large.magnitude).toBeGreaterThan(0.75);
    expect(large.magnitude).toBeGreaterThan(small.magnitude);
    expect(large.angleDeg).toBeGreaterThan(small.angleDeg);
    expect(large.peakVelocityDegPerSec).toBeGreaterThan(small.peakVelocityDegPerSec);

    controller.destroy();
  });

  it('lets an open Shadow DOM element intercept flip-command and exposes defaultPrevented on controller', async () => {
    const root = document.createElement('div');
    const host = document.createElement('x-slider-host');
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowInput = document.createElement('input');
    shadowInput.type = 'range';
    shadowInput.id = 'shadow-range';
    shadow.appendChild(shadowInput);

    const afterBtn = document.createElement('button');
    afterBtn.id = 'after-btn';
    afterBtn.textContent = 'After';

    root.appendChild(host);
    root.appendChild(afterBtn);
    document.body.appendChild(root);

    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    // Focus the shadow input first
    controller.dispatch('next');
    expect(controller.getState().activeTarget?.element).toBe(shadowInput);

    let claimedDetail: FlipCommandDetail | null = null;
    shadowInput.addEventListener('flip-command', (event) => {
      event.preventDefault();
      claimedDetail = event.detail;
    });

    let controllerSawPrevented: boolean | null = null;
    controller.addEventListener('flip-command', (event) => {
      controllerSawPrevented = event.defaultPrevented;
    });

    source.simulateGesture('flip-right', { magnitude: 0.7 });

    expect(claimedDetail).not.toBeNull();
    expect((claimedDetail as FlipCommandDetail | null)?.command).toBe('next');
    expect(controllerSawPrevented).toBe(true);
    // Focus remained on shadowInput because preventDefault() blocked stepping
    expect(controller.getState().activeTarget?.element).toBe(shadowInput);

    controller.destroy();
  });

  it('isolates <dialog open>, resolves flip-up to dismiss, closes dialog, and updates targetCount', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <main>
        <button id="bg-1">BG 1</button>
        <button id="bg-2">BG 2</button>
      </main>
      <dialog id="modal" open>
        <button id="modal-ok">OK</button>
      </dialog>
    `;
    document.body.appendChild(root);

    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const dialog = root.querySelector<HTMLDialogElement>('#modal');
    expect(dialog?.hasAttribute('open')).toBe(true);
    expect(controller.getState().targetCount).toBe(1);

    const commands: string[] = [];
    controller.addEventListener('flip-command', (event) => {
      commands.push(event.detail.command);
    });

    source.simulateGesture('flip-up', { magnitude: 0.6 });

    expect(commands).toEqual(['dismiss']);
    expect(dialog?.hasAttribute('open')).toBe(false);
    expect(controller.getState().targetCount).toBe(2);

    controller.destroy();
  });

  it('dispatches flip-activate and clicks the active element on double-back-tap', async () => {
    const root = document.createElement('div');
    const btn = document.createElement('button');
    btn.id = 'target-btn';
    btn.textContent = 'Confirm';
    const clickSpy = vi.fn();
    btn.addEventListener('click', clickSpy);
    root.appendChild(btn);
    document.body.appendChild(root);

    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    controller.dispatch('next');
    expect(controller.getState().activeTarget?.element).toBe(btn);

    const activated: string[] = [];
    controller.addEventListener('flip-activate', (event) => {
      activated.push(event.detail.target.element.id);
    });

    source.simulateGesture('double-back-tap', { magnitude: 0.7 });

    expect(activated).toEqual(['target-btn']);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('fires flip-recalibrate (auto) and resets tilt to neutral after holding a shifted posture', async () => {
    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless' },
      gestures: { autoRecalibrateDelayMs: 1200 },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const recals: Array<{ reason: string; timestamp: number }> = [];
    const tilts: Array<{ tiltX: number; tiltY: number }> = [];
    controller.addEventListener('flip-recalibrate', (event) => {
      recals.push(event.detail);
    });
    controller.addEventListener('flip-gesture', (event) => {
      if (event.detail.kind === 'continuous') {
        tilts.push({ tiltX: event.detail.tiltX, tiltY: event.detail.tiltY });
      }
    });

    // Establish initial upright baseline
    source.emitMotion({
      timestamp: 0,
      intervalMs: 16,
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
    });

    // Shift 25° right and hold steady with minor handheld tremor
    const rad = (25 * Math.PI) / 180;
    const g25 = { x: -9.8 * Math.sin(rad), y: 9.8 * Math.cos(rad), z: 0 };
    for (let t = 100; t <= 1400; t += 100) {
      source.emitMotion({
        timestamp: t,
        intervalMs: 100,
        accelerationIncludingGravity: g25,
        rotationRate: { alpha: 0, beta: 5, gamma: 0 },
      });
    }

    expect(recals).toHaveLength(1);
    expect(recals[0]?.reason).toBe('auto');
    expect(tilts[0]?.tiltX ?? 0).toBeGreaterThan(0);
    expect(tilts.at(-1)).toEqual({ tiltX: 0, tiltY: 0 });

    controller.destroy();
  });

  it('auto-isolates dynamically opened <dialog open> and dismisses it on flip-up without touching background', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <header><button id="hdr-btn">Header</button></header>
      <main>
        <button id="bg-btn">Background</button>
      </main>
      <dialog id="dyn-modal">
        <button id="dyn-ok">OK</button>
      </dialog>
    `;
    document.body.appendChild(root);

    const scrollBySpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    expect(controller.getState().targetCount).toBe(2);
    const dialog = root.querySelector<HTMLDialogElement>('#dyn-modal');
    expect(dialog).not.toBeNull();
    dialog?.setAttribute('open', '');

    // Also emit a heavy tilt pitch while dialog is open -> must NOT scroll background window
    source.emitMotion({
      timestamp: 10,
      intervalMs: 16,
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
    });
    source.emitMotion({
      timestamp: 200,
      intervalMs: 100,
      accelerationIncludingGravity: { x: 0, y: 6.0, z: -7.7 },
    });
    expect(scrollBySpy).not.toHaveBeenCalled();

    let commandEventTarget: EventTarget | null = null;
    let commandName: string | null = null;
    dialog?.addEventListener('flip-command', (event) => {
      commandEventTarget = event.target;
      commandName = event.detail.command;
    });

    source.simulateGesture('flip-up', { magnitude: 0.6, timestamp: 400 });

    expect(commandName).toBe('dismiss');
    expect(commandEventTarget).toBe(dialog);
    expect(dialog?.hasAttribute('open')).toBe(false);
    expect(controller.getState().targetCount).toBe(2);
    expect(scrollBySpy).not.toHaveBeenCalled();

    controller.destroy();
  });

  it('follows native browser focusin events to keep visible focus synchronized', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <button id="first">First</button>
      <select id="picker">
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
    `;
    document.body.appendChild(root);

    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    const changes: Array<string | null> = [];
    controller.addEventListener('flip-targetchange', (e) => {
      changes.push(e.detail.current?.element.id ?? null);
    });
    await controller.start();

    controller.dispatch('next');
    expect(controller.getState().activeTarget?.element.id).toBe('first');

    const picker = root.querySelector<HTMLSelectElement>('#picker');
    expect(picker).not.toBeNull();
    picker?.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));

    expect(controller.getState().activeTarget?.element).toBe(picker);
    expect(picker?.getAttribute('data-flip-active')).toBe('true');
    expect(changes).toEqual(['first', 'picker']);

    controller.destroy();
  });

  it('restores pre-layer flip target over stale focusin on dialog close in attribute mode', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <button id="btn-1">One</button>
      <button id="btn-2">Two</button>
      <button id="btn-3">Three</button>
      <dialog id="dlg">
        <button id="dlg-btn">Inside</button>
      </dialog>
    `;
    document.body.appendChild(root);

    const btn1 = root.querySelector<HTMLButtonElement>('#btn-1') as HTMLButtonElement;
    const btn2 = root.querySelector<HTMLButtonElement>('#btn-2') as HTMLButtonElement;
    const btn3 = root.querySelector<HTMLButtonElement>('#btn-3') as HTMLButtonElement;
    const dlg = root.querySelector<HTMLDialogElement>('#dlg') as HTMLDialogElement;

    const source = createVirtualSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, focusStrategy: 'attribute', viewportOnly: false },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    // Browser focus sits on btn-1 while flip-it moves focus to btn-2
    btn1.focus();
    controller.dispatch('next'); // btn-2 (btn1.focus() already synced to btn-1)
    expect(controller.getState().activeTarget?.element).toBe(btn2);

    // Open dialog and step onto dlg-btn
    dlg.setAttribute('open', '');
    controller.refreshTargets();
    controller.dispatch('next');
    expect(controller.getState().activeTarget?.element.id).toBe('dlg-btn');

    // Close dialog while browser fires synchronous focusin on stale btn-1
    dlg.removeAttribute('open');
    btn1.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(controller.getState().activeTarget?.element).toBe(btn2);
    expect(btn2.getAttribute('data-flip-active')).toBe('true');

    // Subsequent user focusin after close moves focus normally
    btn3.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(controller.getState().activeTarget?.element).toBe(btn3);
    expect(btn3.getAttribute('data-flip-active')).toBe('true');

    controller.destroy();
  });
});
