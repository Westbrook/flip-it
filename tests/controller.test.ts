// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ClutchSample,
  DefaultFlipCommand,
  DomNavigator,
  FlipActivateDetail,
  FlipCommandDetail,
  FlipError,
  FlipGestureEvent,
  FlipRecalibrateDetail,
  FlipResult,
  FlipState,
  FlipTarget,
  FlipTargetChangeDetail,
  GestureRecognizer,
  GestureRecognizerHooks,
  MotionSample,
  NavigatorOptions,
  OrientationSample,
  SensorSource,
  SensorSourceHandlers,
} from '../src/types.js';

interface MockRecognizerControl {
  motionHandler: (sample: MotionSample) => readonly FlipGestureEvent[];
  orientationHandler: (sample: OrientationSample) => readonly FlipGestureEvent[];
  degradedGyro: boolean;
  clutchedHistory: boolean[];
  recalibrateCount: number;
  resetCount: number;
  onAutoRecalibrate: ((timestamp: number) => void) | undefined;
}

const recognizerControl: MockRecognizerControl = {
  motionHandler: () => [],
  orientationHandler: () => [],
  degradedGyro: false,
  clutchedHistory: [],
  recalibrateCount: 0,
  resetCount: 0,
  onAutoRecalibrate: undefined,
};

const domControl = {
  createCount: 0,
  scrollCalls: [] as Array<{ direction: 'up' | 'down'; px: number | undefined }>,
  snapCalls: [] as Array<{ tiltX: number; tiltY: number }>,
  hapticCalls: [] as Array<'step' | 'activate' | 'error'>,
  destroyCount: 0,
};

function collectTargets(root: HTMLElement | null, selector: string): HTMLElement[] {
  if (!root) {
    return [];
  }
  const found: HTMLElement[] = [];
  const visit = (node: ParentNode): void => {
    for (const child of Array.from(node.children)) {
      if (child instanceof HTMLElement) {
        if (child.matches(selector)) {
          found.push(child);
        }
        if (child.shadowRoot) {
          visit(child.shadowRoot);
        }
        visit(child);
      }
    }
  };
  visit(root);
  return found;
}

function toFlipTarget(element: HTMLElement): FlipTarget {
  const region = element.closest('[data-flip-region], main, nav, header, footer, aside');
  return {
    element,
    regionId: region?.id || region?.tagName.toLowerCase() || 'root',
    rect: element.getBoundingClientRect(),
    label: element.textContent?.trim() || element.id || element.tagName.toLowerCase(),
  };
}

vi.mock('../src/gestures.js', () => ({
  createGestureRecognizer: (
    _options?: unknown,
    hooks?: GestureRecognizerHooks,
  ): GestureRecognizer => {
    recognizerControl.onAutoRecalibrate = hooks?.onAutoRecalibrate;
    return {
      pushMotion: (sample) => recognizerControl.motionHandler(sample),
      pushOrientation: (sample) => recognizerControl.orientationHandler(sample),
      setClutched: (active) => {
        recognizerControl.clutchedHistory.push(active);
      },
      isDegradedGyro: () => recognizerControl.degradedGyro,
      recalibrate: () => {
        recognizerControl.recalibrateCount += 1;
      },
      reset: () => {
        recognizerControl.resetCount += 1;
      },
    };
  },
}));

vi.mock('../src/dom.js', () => ({
  triggerHaptic: (pattern: 'step' | 'activate' | 'error') => {
    domControl.hapticCalls.push(pattern);
  },
  createDomNavigator: (options?: NavigatorOptions): DomNavigator => {
    domControl.createCount += 1;
    const root = options?.root ?? (typeof document !== 'undefined' ? document.body : null);
    const selector = options?.targetSelector ?? 'button, [data-flip-target]';
    let targets: FlipTarget[] = [];
    let currentIndex = -1;

    const refresh = (): readonly FlipTarget[] => {
      const previousEl = targets[currentIndex]?.element ?? null;
      targets = collectTargets(root, selector).map(toFlipTarget);
      if (targets.length === 0) {
        currentIndex = -1;
      } else if (previousEl) {
        const idx = targets.findIndex((t) => t.element === previousEl);
        currentIndex = Math.max(idx, 0);
      } else if (currentIndex < 0 || currentIndex >= targets.length) {
        currentIndex = 0;
      }
      return targets;
    };

    refresh();

    return {
      refresh,
      step(delta) {
        if (targets.length === 0) {
          refresh();
        }
        if (targets.length === 0) {
          return null;
        }
        currentIndex = (currentIndex + delta + targets.length) % targets.length;
        return targets[currentIndex] ?? null;
      },
      stepRegion(delta) {
        if (targets.length === 0) {
          return null;
        }
        const currentRegion = targets[currentIndex]?.regionId;
        const start = Math.max(currentIndex, 0);
        for (let i = 1; i <= targets.length; i++) {
          const idx = (start + delta * i + targets.length * 2) % targets.length;
          const candidate = targets[idx];
          if (candidate && candidate.regionId !== currentRegion) {
            currentIndex = idx;
            return candidate;
          }
        }
        return targets[currentIndex] ?? null;
      },
      snapToTilt(tiltX, tiltY) {
        domControl.snapCalls.push({ tiltX, tiltY });
        if (targets.length === 0) {
          return null;
        }
        currentIndex = tiltX > 0 || tiltY > 0 ? Math.min(targets.length - 1, 1) : 0;
        return targets[currentIndex] ?? null;
      },
      activateCurrent() {
        const current = targets[currentIndex] ?? null;
        if (current) {
          current.element.click();
        }
        return current;
      },
      dismissCurrent() {
        const openDialog = root?.querySelector('dialog[open]');
        if (openDialog) {
          openDialog.removeAttribute('open');
          return true;
        }
        return false;
      },
      hasDismissibleLayer() {
        return Boolean(root?.querySelector('dialog[open]'));
      },
      getActiveLayer() {
        return root?.querySelector<HTMLElement>('dialog[open]') ?? null;
      },
      scroll(direction, px) {
        domControl.scrollCalls.push({ direction, px });
      },
      getCurrent() {
        return targets[currentIndex] ?? null;
      },
      getRoot() {
        return root;
      },
      destroy() {
        domControl.destroyCount += 1;
        targets = [];
        currentIndex = -1;
      },
    };
  },
}));

const { createFlipIt, FlipItController } = await import('../src/controller.js');

interface MockSensorSource extends SensorSource {
  readonly startSpy: ReturnType<typeof vi.fn>;
  readonly stopSpy: ReturnType<typeof vi.fn>;
  readonly requestPermissionSpy: ReturnType<typeof vi.fn>;
  emitMotion(sample?: Partial<MotionSample>): void;
  emitOrientation(sample?: Partial<OrientationSample>): void;
  emitClutch(sample: Partial<ClutchSample> & { active: boolean }): void;
  emitError(error: FlipError): void;
}

function createMockSensorSource(options?: {
  startResult?: FlipResult<void>;
  permissionResult?: FlipResult<'granted'>;
  omitRequestPermission?: boolean;
}): MockSensorSource {
  let handlers: SensorSourceHandlers | null = null;
  const startSpy = vi.fn((h: SensorSourceHandlers): FlipResult<void> => {
    handlers = h;
    return options?.startResult ?? { ok: true, value: undefined };
  });
  const stopSpy = vi.fn(() => {
    handlers = null;
  });
  const requestPermissionSpy = vi.fn(async (): Promise<FlipResult<'granted'>> => {
    return options?.permissionResult ?? { ok: true, value: 'granted' };
  });

  const source: MockSensorSource = {
    start: startSpy,
    stop: stopSpy,
    startSpy,
    stopSpy,
    requestPermissionSpy,
    emitMotion(sample = {}) {
      handlers?.onMotion({
        acceleration: sample.acceleration ?? { x: 0, y: 0, z: 0 },
        accelerationIncludingGravity: sample.accelerationIncludingGravity ?? { x: 0, y: 0, z: 9.8 },
        rotationRate: sample.rotationRate ?? { alpha: 0, beta: 0, gamma: 0 },
        intervalMs: sample.intervalMs ?? 16,
        timestamp: sample.timestamp ?? 100,
      });
    },
    emitOrientation(sample = {}) {
      handlers?.onOrientation({
        alpha: sample.alpha ?? 0,
        beta: sample.beta ?? 0,
        gamma: sample.gamma ?? 0,
        absolute: sample.absolute ?? false,
        timestamp: sample.timestamp ?? 100,
      });
    },
    emitClutch(sample) {
      handlers?.onClutch?.({
        active: sample.active,
        pointerId: sample.pointerId ?? 1,
        clientX: sample.clientX ?? 300,
        clientY: sample.clientY ?? 400,
        contactArea: sample.contactArea ?? 120,
        handedness: sample.handedness ?? 'right',
        timestamp: sample.timestamp ?? 100,
      });
    },
    emitError(error) {
      handlers?.onError?.(error);
    },
  };

  if (!options?.omitRequestPermission) {
    source.requestPermission = requestPermissionSpy;
  }

  return source;
}

function makeFlipEvent(
  type: 'flip-left' | 'flip-right' | 'flip-up' | 'flip-down',
  clutched = false,
  timestamp = 100,
): FlipGestureEvent {
  return {
    kind: 'discrete',
    type,
    magnitude: 0.7,
    peakVelocityDegPerSec: 220,
    angleDeg: 28,
    durationMs: 60,
    clutched,
    timestamp,
  };
}

function makeBackTapEvent(
  type: 'back-tap' | 'double-back-tap',
  clutched = false,
  timestamp = 100,
): FlipGestureEvent {
  return {
    kind: 'discrete',
    type,
    magnitude: 0.8,
    peakImpulseMps2: 11,
    clutched,
    timestamp,
  };
}

function makeTiltEvent(
  tiltX: number,
  tiltY: number,
  timestamp = 100,
  clutched = false,
): FlipGestureEvent {
  return {
    kind: 'continuous',
    type: 'tilt',
    tiltX,
    tiltY,
    deltaRollDeg: tiltX * 28,
    deltaPitchDeg: tiltY * 28,
    clutched,
    timestamp,
  };
}

describe('FlipItController', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    recognizerControl.motionHandler = () => [];
    recognizerControl.orientationHandler = () => [];
    recognizerControl.degradedGyro = false;
    recognizerControl.clutchedHistory = [];
    recognizerControl.recalibrateCount = 0;
    recognizerControl.resetCount = 0;
    domControl.createCount = 0;
    domControl.scrollCalls = [];
    domControl.snapCalls = [];
    domControl.hapticCalls = [];
    domControl.destroyCount = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a FlipItController instance via createFlipIt with default bindings', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <main id="main-region">
        <button id="btn-1">One</button>
        <button id="btn-2">Two</button>
      </main>
      <footer id="footer-region">
        <button id="btn-3">Three</button>
      </footer>
    `;
    document.body.appendChild(root);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });

    expect(controller).toBeInstanceOf(FlipItController);
    expect(controller.getState().status).toBe('idle');

    const startRes = await controller.start();
    expect(startRes).toEqual({ ok: true, value: undefined });
    expect(controller.getState().status).toBe('active');
    expect(controller.getState().targetCount).toBe(3);
    expect(controller.getState().activeTarget?.element.id).toBe('btn-1');

    // flip-right -> next
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();
    expect(controller.getState().activeTarget?.element.id).toBe('btn-2');
    expect(domControl.hapticCalls).toContain('step');

    // flip-left -> prev
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-left')];
    source.emitMotion();
    expect(controller.getState().activeTarget?.element.id).toBe('btn-1');

    // flip-up -> dismiss (no open dialog: safe no-op, no region jump, no extra haptic)
    const hapticsBeforeFlipUp = domControl.hapticCalls.length;
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-up')];
    source.emitMotion();
    expect(controller.getState().activeTarget?.element.id).toBe('btn-1');
    expect(domControl.hapticCalls.length).toBe(hapticsBeforeFlipUp);

    // double-back-tap -> activate
    const clickSpy = vi.fn();
    root.querySelector<HTMLButtonElement>('#btn-1')?.addEventListener('click', clickSpy);
    recognizerControl.motionHandler = () => [makeBackTapEvent('double-back-tap')];
    source.emitMotion();
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(domControl.hapticCalls).toContain('activate');

    // back-tap is unbound by default, still fires flip-gesture without flip-command
    const gestures: string[] = [];
    const commands: string[] = [];
    controller.addEventListener('flip-gesture', (e) => gestures.push(e.detail.type));
    controller.addEventListener('flip-command', (e) => commands.push(e.detail.command));
    recognizerControl.motionHandler = () => [makeBackTapEvent('back-tap')];
    source.emitMotion();
    expect(gestures).toEqual(['back-tap']);
    expect(commands).toEqual([]);

    controller.destroy();
  });

  it('verifies Split Hybrid dispatch: non-bubbling flip-gesture and Shadow DOM crossing flip-command', async () => {
    const root = document.createElement('div');
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowBtn = document.createElement('button');
    shadowBtn.id = 'shadow-btn';
    const lightBtn = document.createElement('button');
    lightBtn.id = 'light-btn';

    shadow.appendChild(shadowBtn);
    root.appendChild(host);
    root.appendChild(lightBtn);
    document.body.appendChild(root);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    // 1. flip-gesture fires on controller and root (non-bubbling)
    const gestureOrder: string[] = [];
    const childGestureSpy = vi.fn();
    controller.addEventListener('flip-gesture', (e) => {
      gestureOrder.push('controller');
      expect(e.bubbles).toBe(false);
      expect(e.cancelable).toBe(true);
    });
    root.addEventListener('flip-gesture', (e) => {
      gestureOrder.push('root');
      expect(e.bubbles).toBe(false);
      expect(e.cancelable).toBe(true);
    });
    host.addEventListener('flip-gesture', childGestureSpy);

    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();
    expect(gestureOrder).toEqual(['controller', 'root']);
    expect(childGestureSpy).not.toHaveBeenCalled();
    expect(controller.getState().activeTarget?.element).toBe(lightBtn);

    // 2. preventDefault() on flip-gesture suppresses command (on either controller or globalDomTarget)
    const commandOnSuppress = vi.fn();
    controller.addEventListener('flip-command', commandOnSuppress);
    root.addEventListener(
      'flip-gesture',
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-left')];
    source.emitMotion();
    expect(commandOnSuppress).not.toHaveBeenCalled();
    expect(controller.getState().activeTarget?.element).toBe(lightBtn);
    controller.removeEventListener('flip-command', commandOnSuppress);

    // Step back to shadowBtn
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-left')];
    source.emitMotion();
    expect(controller.getState().activeTarget?.element).toBe(shadowBtn);

    // 3. flip-command fires on activeTarget (shadowBtn) with bubbles: true, composed: true and crosses Shadow DOM boundary
    const seenTargets: string[] = [];
    shadowBtn.addEventListener(
      'flip-command',
      (e) => {
        seenTargets.push('shadowBtn');
        expect(e.bubbles).toBe(true);
        expect(e.composed).toBe(true);
        expect(e.cancelable).toBe(true);
      },
      { once: true },
    );
    shadow.addEventListener(
      'flip-command',
      () => {
        seenTargets.push('shadowRoot');
      },
      { once: true },
    );
    host.addEventListener(
      'flip-command',
      () => {
        seenTargets.push('host');
      },
      { once: true },
    );
    root.addEventListener(
      'flip-command',
      (e) => {
        seenTargets.push('root');
        expect((e as CustomEvent<FlipCommandDetail>).detail.command).toBe('next');
      },
      { once: true },
    );
    controller.addEventListener(
      'flip-command',
      (e) => {
        seenTargets.push('controller');
        expect(e.bubbles).toBe(false);
      },
      { once: true },
    );

    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();
    expect(seenTargets).toEqual(['shadowBtn', 'shadowRoot', 'host', 'root', 'controller']);
    expect(controller.getState().activeTarget?.element).toBe(lightBtn);

    // Move back to shadowBtn and verify Shadow DOM component calling preventDefault() cancels default navigation
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-left')];
    source.emitMotion();
    expect(controller.getState().activeTarget?.element).toBe(shadowBtn);

    let controllerSawPrevented: boolean | null = null;
    controller.addEventListener(
      'flip-command',
      (e) => {
        controllerSawPrevented = e.defaultPrevented;
      },
      { once: true },
    );
    shadow.addEventListener(
      'flip-command',
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();
    expect(controllerSawPrevented).toBe(true);
    expect(controller.getState().activeTarget?.element).toBe(shadowBtn);

    // Also verify dispatch() returns false when prevented
    root.addEventListener(
      'flip-command',
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
    expect(controller.dispatch('next')).toBe(false);
    expect(controller.getState().activeTarget?.element).toBe(shadowBtn);

    controller.destroy();
  });

  it('does not duplicate flip-command when globalDomTarget equals localTarget', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const rootCommandListener = vi.fn();
    root.addEventListener('flip-command', rootCommandListener);
    controller.dispatch('scroll-down');

    expect(rootCommandListener).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('prevents element.click() when flip-activate calls preventDefault()', async () => {
    const root = document.createElement('div');
    const btn = document.createElement('button');
    root.appendChild(btn);
    document.body.appendChild(root);

    const clickSpy = vi.fn();
    btn.addEventListener('click', clickSpy);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const activateEvents: FlipActivateDetail[] = [];
    btn.addEventListener(
      'flip-activate',
      (e) => {
        activateEvents.push(e.detail);
        e.preventDefault();
      },
      { once: true },
    );

    expect(controller.dispatch('activate')).toBe(true);
    expect(activateEvents).toHaveLength(1);
    expect(activateEvents[0]?.target.element).toBe(btn);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(domControl.hapticCalls).not.toContain('activate');

    // Without preventDefault, click() runs
    controller.dispatch('activate');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(domControl.hapticCalls).toContain('activate');

    controller.destroy();
  });

  it('maps flip-up to dismiss by default (safe no-op when closed, closes <dialog open>) and honors custom binding overrides', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <header id="hdr"><button id="b1">B1</button></header>
      <main id="mn"><button id="b2">B2</button></main>
      <dialog id="dlg">Modal</dialog>
    `;
    document.body.appendChild(root);
    const dialog = root.querySelector('dialog') as HTMLDialogElement;

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const commands: DefaultFlipCommand[] = [];
    controller.addEventListener('flip-command', (e) => commands.push(e.detail.command));

    // Closed dialog -> dismiss (preserves focus on b1 without jumping regions)
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-up')];
    source.emitMotion();
    expect(commands).toEqual(['dismiss']);
    expect(controller.getState().activeTarget?.element.id).toBe('b1');

    // Open dialog -> dismiss closes it
    dialog.setAttribute('open', '');
    source.emitMotion();
    expect(commands).toEqual(['dismiss', 'dismiss']);
    expect(dialog.hasAttribute('open')).toBe(false);

    // Explicit user binding on flip-up overrides default dismiss behavior
    dialog.setAttribute('open', '');
    const customController = createFlipIt({
      source,
      navigator: { root },
      bindings: { 'flip-up': 'scroll-up' },
      watchdogTimeoutMs: 0,
    });
    const customCommands: DefaultFlipCommand[] = [];
    customController.addEventListener('flip-command', (e) => customCommands.push(e.detail.command));
    await customController.start();
    source.emitMotion();
    expect(customCommands).toEqual(['scroll-up']);
    expect(dialog.hasAttribute('open')).toBe(true);

    controller.destroy();
    customController.destroy();
  });

  it('enforces clutch gating in required mode, re-zeros on engage, and processes when clutched', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<button id="b1">1</button><button id="b2">2</button>';
    document.body.appendChild(root);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      clutch: { mode: 'required' },
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const gestureListener = vi.fn();
    const stateChanges: FlipState[] = [];
    controller.addEventListener('flip-gesture', gestureListener);
    controller.addEventListener('flip-statechange', (e) => stateChanges.push(e.detail));

    // Unclutched: discrete and continuous gestures are completely ignored
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right', false)];
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, 0.9, 100, false)];
    source.emitMotion();
    source.emitOrientation();
    expect(gestureListener).not.toHaveBeenCalled();
    expect(domControl.scrollCalls).toHaveLength(0);
    expect(controller.getState().activeTarget?.element.id).toBe('b1');

    // Engage clutch -> updates state, calls recognizer.setClutched(true), emits statechange
    source.emitClutch({ active: true, handedness: 'left' });
    expect(recognizerControl.clutchedHistory).toEqual([true]);
    expect(controller.getState().clutched).toBe(true);
    expect(controller.getState().handedness).toBe('left');
    expect(stateChanges.at(-1)?.clutched).toBe(true);

    // Clutched: gestures are processed
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right', true)];
    source.emitMotion();
    expect(gestureListener).toHaveBeenCalledTimes(1);
    expect(controller.getState().activeTarget?.element.id).toBe('b2');

    // Disengage clutch -> ignored again
    source.emitClutch({ active: false, handedness: 'left' });
    expect(recognizerControl.clutchedHistory).toEqual([true, false]);
    source.emitMotion();
    expect(gestureListener).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('handles continuous tilt in spatial and cycle modes', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<button id="b1">1</button><button id="b2">2</button>';
    document.body.appendChild(root);

    // Spatial mode
    const spatialSource = createMockSensorSource();
    const spatial = createFlipIt({
      source: spatialSource,
      navigator: { root, mode: 'spatial' },
      watchdogTimeoutMs: 0,
    });
    const targetChanges: FlipTargetChangeDetail[] = [];
    spatial.addEventListener('flip-targetchange', (e) => targetChanges.push(e.detail));
    await spatial.start();

    // (0, 0) tilt does not call snapToTilt
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, 0, 100)];
    spatialSource.emitOrientation();
    expect(domControl.snapCalls).toHaveLength(0);

    // Non-zero tilt snaps and emits flip-targetchange
    recognizerControl.orientationHandler = () => [makeTiltEvent(0.6, 0.2, 120)];
    spatialSource.emitOrientation();
    expect(domControl.snapCalls).toEqual([{ tiltX: 0.6, tiltY: 0.2 }]);
    expect(targetChanges).toHaveLength(1);
    expect(targetChanges[0]?.previous?.element.id).toBe('b1');
    expect(targetChanges[0]?.current?.element.id).toBe('b2');
    spatial.destroy();

    // Cycle mode disables tilt-to-scroll by default
    const cycleDefaultSource = createMockSensorSource();
    const cycleDefault = createFlipIt({
      source: cycleDefaultSource,
      navigator: { root, mode: 'cycle' },
      watchdogTimeoutMs: 0,
    });
    await cycleDefault.start();
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, 0.95, 100)];
    cycleDefaultSource.emitOrientation();
    expect(domControl.scrollCalls).toHaveLength(0);
    cycleDefault.destroy();

    // Cycle mode opt-in auto-scroll with 250ms throttle
    const cycleSource = createMockSensorSource();
    const cycle = createFlipIt({
      source: cycleSource,
      navigator: { root, mode: 'cycle', tiltScroll: true },
      watchdogTimeoutMs: 0,
    });
    await cycle.start();

    recognizerControl.orientationHandler = () => [makeTiltEvent(0, 0.74, 100)];
    cycleSource.emitOrientation();
    expect(domControl.scrollCalls).toHaveLength(0);

    recognizerControl.orientationHandler = () => [makeTiltEvent(0, 0.75, 200)];
    cycleSource.emitOrientation();
    expect(domControl.scrollCalls).toEqual([{ direction: 'down', px: undefined }]);

    // Within 250ms -> throttled
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, -0.9, 400)];
    cycleSource.emitOrientation();
    expect(domControl.scrollCalls).toHaveLength(1);

    // >= 250ms later -> scrolls up
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, -0.9, 450)];
    cycleSource.emitOrientation();
    expect(domControl.scrollCalls).toEqual([
      { direction: 'down', px: undefined },
      { direction: 'up', px: undefined },
    ]);

    cycle.destroy();
  });

  it('emits SENSOR_SILENT after watchdogTimeoutMs and clears timer when a sample arrives', async () => {
    vi.useFakeTimers();

    const silentSource = createMockSensorSource();
    const silentCtrl = createFlipIt({
      source: silentSource,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 1500,
    });
    const errors: FlipError[] = [];
    silentCtrl.addEventListener('flip-error', (e) => errors.push(e.detail));

    await silentCtrl.start();
    vi.advanceTimersByTime(1499);
    expect(errors).toHaveLength(0);
    expect(silentCtrl.getState().status).toBe('active');

    vi.advanceTimersByTime(1);
    expect(errors).toEqual([
      {
        code: 'SENSOR_SILENT',
        message: 'No sensor events received within watchdog timeout',
      },
    ]);
    expect(silentCtrl.getState().status).toBe('error');
    expect(domControl.hapticCalls).toContain('error');
    silentCtrl.destroy();

    // Clears watchdog if orientation or motion sample arrives
    const activeSource = createMockSensorSource();
    const activeCtrl = createFlipIt({
      source: activeSource,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 1000,
    });
    const activeErrors: FlipError[] = [];
    activeCtrl.addEventListener('flip-error', (e) => activeErrors.push(e.detail));

    await activeCtrl.start();
    vi.advanceTimersByTime(500);
    activeSource.emitOrientation();
    vi.advanceTimersByTime(2000);
    expect(activeErrors).toHaveLength(0);
    expect(activeCtrl.getState().status).toBe('active');
    activeCtrl.destroy();
  });

  it('transitions to degraded status when recognizer reports degraded gyro', async () => {
    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
    });
    const statuses: string[] = [];
    controller.addEventListener('flip-statechange', (e) => statuses.push(e.detail.status));

    await controller.start();
    recognizerControl.motionHandler = () => {
      recognizerControl.degradedGyro = true;
      return [];
    };
    source.emitMotion();

    expect(controller.getState().status).toBe('degraded');
    expect(controller.getState().degradedGyro).toBe(true);
    expect(statuses).toEqual(['active', 'degraded']);
    controller.destroy();
  });

  it('auto-pauses and auto-resumes on visibilitychange without overriding manual pause', async () => {
    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
      pauseOnHidden: true,
    });

    await controller.start();
    expect(controller.getState().status).toBe('active');
    expect(source.startSpy).toHaveBeenCalledTimes(1);

    // Hidden -> auto-pause
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getState().status).toBe('paused');
    expect(source.stopSpy).toHaveBeenCalledTimes(1);

    // Visible -> auto-resume
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getState().status).toBe('active');
    expect(source.startSpy).toHaveBeenCalledTimes(2);

    // Manual pause should NOT auto-resume when document becomes visible
    controller.pause();
    expect(controller.getState().status).toBe('paused');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getState().status).toBe('paused');

    controller.destroy();
  });

  it('handles AbortSignal (pre-aborted and runtime abort) and [Symbol.dispose]()', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const preSource = createMockSensorSource();
    const preCtrl = createFlipIt({
      source: preSource,
      signal: preAborted.signal,
      watchdogTimeoutMs: 0,
    });
    expect(preCtrl.getState().status).toBe('destroyed');
    const preStart = await preCtrl.start();
    expect(preStart.ok).toBe(false);
    expect(preSource.startSpy).not.toHaveBeenCalled();

    const abortController = new AbortController();
    const source = createMockSensorSource();
    const ctrl = createFlipIt({
      source,
      signal: abortController.signal,
      watchdogTimeoutMs: 0,
    });
    await ctrl.start();
    abortController.abort();
    expect(ctrl.getState().status).toBe('destroyed');
    expect(source.stopSpy).toHaveBeenCalled();
    expect(domControl.destroyCount).toBe(1);

    // [Symbol.dispose]() is idempotent
    const disposeSource = createMockSensorSource();
    const disposable = createFlipIt({
      source: disposeSource,
      watchdogTimeoutMs: 0,
    });
    await disposable.start();
    disposable[Symbol.dispose]();
    disposable[Symbol.dispose]();
    expect(disposable.getState().status).toBe('destroyed');
    expect(domControl.destroyCount).toBe(2);
  });

  it('skips DOM navigator and DOM events in headless mode', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<button>Btn</button>';
    document.body.appendChild(root);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { mode: 'headless', root },
      eventTarget: root,
      watchdogTimeoutMs: 0,
    });

    expect(domControl.createCount).toBe(0);

    const domGestureSpy = vi.fn();
    const domCommandSpy = vi.fn();
    const ctrlGestureSpy = vi.fn();
    const ctrlCommandSpy = vi.fn();

    root.addEventListener('flip-gesture', domGestureSpy);
    root.addEventListener('flip-command', domCommandSpy);
    controller.addEventListener('flip-gesture', ctrlGestureSpy);
    controller.addEventListener('flip-command', ctrlCommandSpy);

    await controller.start();
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();

    expect(domGestureSpy).not.toHaveBeenCalled();
    expect(domCommandSpy).not.toHaveBeenCalled();
    expect(ctrlGestureSpy).toHaveBeenCalledTimes(1);
    expect(ctrlCommandSpy).toHaveBeenCalledTimes(1);
    expect(controller.refreshTargets()).toEqual([]);

    controller.destroy();
  });

  it('supports requestPermission, stop, recalibrate, refreshTargets, and source errors', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<button id="b1">1</button>';
    document.body.appendChild(root);

    const permSource = createMockSensorSource({
      permissionResult: { ok: true, value: 'granted' },
    });
    const ctrl = createFlipIt({
      source: permSource,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    expect(await ctrl.requestPermission()).toEqual({ ok: true, value: 'granted' });
    expect(permSource.requestPermissionSpy).toHaveBeenCalledTimes(1);

    await ctrl.start();
    const btn2 = document.createElement('button');
    btn2.id = 'b2';
    root.appendChild(btn2);
    const refreshed = ctrl.refreshTargets();
    expect(refreshed).toHaveLength(2);
    expect(ctrl.getState().targetCount).toBe(2);

    ctrl.recalibrate();
    expect(recognizerControl.recalibrateCount).toBe(1);

    ctrl.stop();
    expect(ctrl.getState().status).toBe('idle');
    expect(recognizerControl.resetCount).toBeGreaterThanOrEqual(2);

    // Fallback requestPermission when source does not implement it
    const noPermSource = createMockSensorSource({ omitRequestPermission: true });
    const noPermCtrl = createFlipIt({
      source: noPermSource,
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
    });
    expect(await noPermCtrl.requestPermission()).toEqual({ ok: true, value: 'granted' });

    // Source error handling
    const errCtrl = createFlipIt({
      source: createMockSensorSource({
        startResult: { ok: false, error: { code: 'PERMISSION_DENIED', message: 'Denied' } },
      }),
      navigator: { mode: 'headless' },
      watchdogTimeoutMs: 0,
    });
    const errs: FlipError[] = [];
    errCtrl.addEventListener('flip-error', (e) => errs.push(e.detail));
    const res = await errCtrl.start();
    expect(res.ok).toBe(false);
    expect(errCtrl.getState().status).toBe('error');
    expect(errs).toEqual([{ code: 'PERMISSION_DENIED', message: 'Denied' }]);

    ctrl.destroy();
    noPermCtrl.destroy();
    errCtrl.destroy();
  });

  it('respects dispatchDomEvents: false, controller-level preventDefault on tilt, and unbinding', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <header id="hdr"><button id="b1">1</button></header>
      <main id="mn"><button id="b2">2</button></main>
    `;
    document.body.appendChild(root);

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, mode: 'spatial' },
      dispatchDomEvents: false,
      bindings: { 'flip-right': null },
      watchdogTimeoutMs: 0,
    });

    const domCmd = vi.fn();
    const ctrlCmd = vi.fn();
    root.addEventListener('flip-command', domCmd);
    controller.addEventListener('flip-command', ctrlCmd);

    await controller.start();

    // Unbound flip-right produces no command
    recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
    source.emitMotion();
    expect(ctrlCmd).not.toHaveBeenCalled();

    // dispatchDomEvents: false still allows navigator and controller events without DOM events
    expect(controller.dispatch('prev-region')).toBe(true);
    expect(domCmd).not.toHaveBeenCalled();
    expect(ctrlCmd).toHaveBeenCalledTimes(1);

    // Controller preventDefault on flip-gesture suppresses spatial tilt snap
    controller.addEventListener(
      'flip-gesture',
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
    recognizerControl.orientationHandler = () => [makeTiltEvent(0.8, 0.2, 200)];
    source.emitOrientation();
    expect(domControl.snapCalls).toHaveLength(0);

    // recalibrate via dispatch
    expect(controller.dispatch('recalibrate')).toBe(true);
    expect(recognizerControl.recalibrateCount).toBe(1);

    controller.destroy();
  });

  it('emits non-bubbling flip-recalibrate events for manual, clutch, and auto triggers', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    const ctrlRecals: FlipRecalibrateDetail[] = [];
    const domRecals: FlipRecalibrateDetail[] = [];
    controller.addEventListener('flip-recalibrate', (e) => {
      expect(e.bubbles).toBe(false);
      ctrlRecals.push(e.detail);
    });
    root.addEventListener('flip-recalibrate', (e) => {
      expect(e.bubbles).toBe(false);
      domRecals.push(e.detail);
    });

    // Manual
    controller.recalibrate();
    // Clutch engage (only fires on false -> true transition)
    source.emitClutch({ active: true, timestamp: 200 });
    source.emitClutch({ active: true, timestamp: 250 });
    source.emitClutch({ active: false, timestamp: 300 });
    // Auto via hook
    recognizerControl.onAutoRecalibrate?.(1500);

    expect(ctrlRecals.map((r) => r.reason)).toEqual(['manual', 'clutch', 'auto']);
    expect(domRecals.map((r) => r.reason)).toEqual(['manual', 'clutch', 'auto']);
    expect(ctrlRecals[1]?.timestamp).toBe(200);
    expect(ctrlRecals[2]?.timestamp).toBe(1500);

    controller.destroy();
  });

  it('suppresses cycle tilt scrolling and dispatches dismiss directly on <dialog open> when activeTarget is null', async () => {
    const root = document.createElement('div');
    root.innerHTML = `<dialog id="modal" open><button id="ok">OK</button></dialog>`;
    document.body.appendChild(root);
    const dialog = root.querySelector<HTMLDialogElement>('#modal');
    if (!dialog) throw new Error('Expected dialog');

    const source = createMockSensorSource();
    const controller = createFlipIt({
      source,
      navigator: { root, mode: 'cycle', tiltScroll: true },
      watchdogTimeoutMs: 0,
    });
    await controller.start();

    // Heavy tilt in cycle mode must NOT trigger background scroll while dialog is open
    recognizerControl.orientationHandler = () => [makeTiltEvent(0, -0.95, 500)];
    source.emitOrientation();
    expect(domControl.scrollCalls).toHaveLength(0);

    // Clear active target and verify dismiss targets <dialog open> directly
    const okBtn = root.querySelector<HTMLButtonElement>('#ok');
    if (okBtn) okBtn.remove();
    controller.refreshTargets();
    expect(controller.getState().activeTarget).toBeNull();

    let seenTarget: EventTarget | null = null;
    let seenCommand: string | null = null;
    dialog.addEventListener('flip-command', (e) => {
      seenTarget = e.target;
      seenCommand = e.detail.command;
    });

    recognizerControl.motionHandler = () => [makeFlipEvent('flip-up')];
    source.emitMotion();

    expect(seenCommand).toBe('dismiss');
    expect(seenTarget).toBe(dialog);
    expect(dialog.hasAttribute('open')).toBe(false);

    controller.destroy();
  });

  it('acquires debounced Screen Wake Lock on activity and releases after idle timeout', async () => {
    vi.useFakeTimers();
    const origWakeLock = (navigator as unknown as { wakeLock?: unknown }).wakeLock;
    const releaseMock = vi.fn(async () => {});
    const releaseListeners: Array<() => void> = [];
    const sentinel = {
      release: releaseMock,
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (type === 'release') releaseListeners.push(cb);
      }),
    };
    const requestMock = vi.fn(async () => sentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    try {
      const source = createMockSensorSource();
      const controller = createFlipIt({
        source,
        wakeLock: { enabled: true, timeoutMs: 5000 },
        watchdogTimeoutMs: 0,
      });
      await controller.start();

      // Raw motion frames without a gesture do NOT acquire a lock
      recognizerControl.motionHandler = () => [];
      source.emitMotion();
      await Promise.resolve();
      expect(requestMock).not.toHaveBeenCalled();
      expect(controller.getState().wakeLockActive).toBe(false);

      // Dispatching a command acquires the lock
      controller.dispatch('next');
      await Promise.resolve();
      await Promise.resolve();
      expect(requestMock).toHaveBeenCalledTimes(1);
      expect(requestMock).toHaveBeenCalledWith('screen');
      expect(controller.getState().wakeLockActive).toBe(true);

      // Activity resets the debounce timer
      vi.advanceTimersByTime(3000);
      recognizerControl.motionHandler = () => [makeFlipEvent('flip-right')];
      source.emitMotion();
      vi.advanceTimersByTime(3000);
      expect(releaseMock).not.toHaveBeenCalled();
      expect(controller.getState().wakeLockActive).toBe(true);

      // Idle past timeout releases the lock
      vi.advanceTimersByTime(2000);
      expect(releaseMock).toHaveBeenCalledTimes(1);
      expect(controller.getState().wakeLockActive).toBe(false);

      // External release event clears wakeLockActive
      controller.dispatch('next');
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.getState().wakeLockActive).toBe(true);
      releaseListeners.at(-1)?.();
      expect(controller.getState().wakeLockActive).toBe(false);

      controller.destroy();
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: origWakeLock,
      });
      vi.useRealTimers();
    }
  });

  it('releases Screen Wake Lock on pause, stop, hidden, destroy, and late resolution without leaking', async () => {
    vi.useFakeTimers();
    const origWakeLock = (navigator as unknown as { wakeLock?: unknown }).wakeLock;
    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');

    const deferred: {
      resolve?: (s: { release: () => Promise<void>; addEventListener: () => void }) => void;
    } = {};
    const releaseMock = vi.fn(async () => {});
    const sentinel = {
      release: releaseMock,
      addEventListener: vi.fn(),
    };
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce(sentinel)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            deferred.resolve = resolve;
          }),
      );
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: requestMock },
    });

    try {
      const source = createMockSensorSource();
      const controller = createFlipIt({
        source,
        wakeLock: true,
        watchdogTimeoutMs: 0,
      });
      await controller.start();

      // Acquire and pause -> release
      controller.dispatch('next');
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.getState().wakeLockActive).toBe(true);
      controller.pause();
      expect(releaseMock).toHaveBeenCalledTimes(1);
      expect(controller.getState().wakeLockActive).toBe(false);

      // Resume and start a pending request, then stop BEFORE it resolves -> late sentinel released
      controller.resume();
      controller.dispatch('next');
      controller.stop();
      deferred.resolve?.(sentinel);
      await Promise.resolve();
      await Promise.resolve();
      expect(releaseMock).toHaveBeenCalledTimes(2);
      expect(controller.getState().wakeLockActive).toBe(false);

      // Rejected request fails silently with no flip-error
      const errors: string[] = [];
      controller.addEventListener('flip-error', (e) => errors.push(e.detail.code));
      requestMock.mockRejectedValueOnce(new Error('Battery saver active'));
      await controller.start();
      controller.dispatch('next');
      await Promise.resolve();
      await Promise.resolve();
      expect(errors).toEqual([]);
      expect(controller.getState().wakeLockActive).toBe(false);

      // wakeLock: false never calls request()
      requestMock.mockClear();
      const disabledCtrl = createFlipIt({
        source: createMockSensorSource(),
        wakeLock: false,
        watchdogTimeoutMs: 0,
      });
      await disabledCtrl.start();
      disabledCtrl.dispatch('next');
      await Promise.resolve();
      expect(requestMock).not.toHaveBeenCalled();

      // visibilityState hidden releases wake lock
      requestMock.mockResolvedValueOnce(sentinel);
      controller.dispatch('next');
      await Promise.resolve();
      await Promise.resolve();
      expect(controller.getState().wakeLockActive).toBe(true);
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(releaseMock).toHaveBeenCalledTimes(3);
      expect(controller.getState().wakeLockActive).toBe(false);

      controller.destroy();
      disabledCtrl.destroy();
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        configurable: true,
        value: origWakeLock,
      });
      if (origVisibility) {
        Object.defineProperty(document, 'visibilityState', origVisibility);
      }
      vi.useRealTimers();
    }
  });
});
