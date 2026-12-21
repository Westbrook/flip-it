// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserSensorSource } from '../src/sensors.js';
import type {
  ClutchSample,
  FlipError,
  MotionSample,
  OrientationSample,
  SensorSourceHandlers,
} from '../src/types.js';

interface TestWindowOptions {
  readonly isSecureContext?: boolean;
  readonly innerWidth?: number;
  readonly angle?: number;
  readonly hasDeviceMotion?: boolean;
  readonly hasDeviceOrientation?: boolean;
  readonly extra?: Record<string, unknown>;
}

function createTestWindow(opts: TestWindowOptions = {}): Window {
  const target = new EventTarget();
  const doc = document.implementation.createHTMLDocument('test');
  const winObj: Record<string, unknown> = {
    isSecureContext: opts.isSecureContext ?? true,
    innerWidth: opts.innerWidth ?? 400,
    screen: {
      orientation: {
        angle: opts.angle ?? 0,
      },
    },
    document: doc,
    performance: window.performance,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    ...opts.extra,
  };

  if (opts.hasDeviceMotion ?? true) {
    winObj.DeviceMotionEvent = class {};
  }
  if (opts.hasDeviceOrientation ?? true) {
    winObj.DeviceOrientationEvent = class {};
  }

  return winObj as unknown as Window;
}

function createHandlers(): {
  handlers: SensorSourceHandlers;
  motions: MotionSample[];
  orientations: OrientationSample[];
  clutches: ClutchSample[];
  errors: FlipError[];
} {
  const motions: MotionSample[] = [];
  const orientations: OrientationSample[] = [];
  const clutches: ClutchSample[] = [];
  const errors: FlipError[] = [];
  return {
    motions,
    orientations,
    clutches,
    errors,
    handlers: {
      onMotion: (sample) => motions.push(sample),
      onOrientation: (sample) => orientations.push(sample),
      onClutch: (sample) => clutches.push(sample),
      onError: (err) => errors.push(err),
    },
  };
}

function dispatchDeviceMotion(
  win: Window,
  data: {
    acceleration?: { x: number | null; y: number | null; z: number | null } | null;
    accelerationIncludingGravity?: { x: number | null; y: number | null; z: number | null } | null;
    rotationRate?: { alpha: number | null; beta: number | null; gamma: number | null } | null;
    interval?: number;
  },
): void {
  const event = Object.assign(new Event('devicemotion'), data);
  win.dispatchEvent(event);
}

function dispatchDeviceOrientation(
  win: Window,
  data: {
    alpha?: number | null;
    beta?: number | null;
    gamma?: number | null;
    absolute?: boolean;
  },
): void {
  const event = Object.assign(new Event('deviceorientation'), data);
  win.dispatchEvent(event);
}

function createPointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: {
    pointerId?: number;
    isPrimary?: boolean;
    pointerType?: string;
    button?: number;
    clientX?: number;
    clientY?: number;
    width?: number;
    height?: number;
    bubbles?: boolean;
  } = {},
): Event {
  return Object.assign(new Event(type, { bubbles: init.bubbles ?? true }), {
    pointerId: init.pointerId ?? 1,
    isPrimary: init.isPrimary ?? true,
    pointerType: init.pointerType ?? 'touch',
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    width: init.width ?? 1,
    height: init.height ?? 1,
  });
}

describe('createBrowserSensorSource', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('environment guards & requestPermission', () => {
    it('returns SSR_UNAVAILABLE when window is undefined', async () => {
      vi.stubGlobal('window', undefined);
      const source = createBrowserSensorSource();
      const { handlers } = createHandlers();

      const startResult = source.start(handlers);
      expect(startResult.ok).toBe(false);
      if (!startResult.ok) {
        expect(startResult.error.code).toBe('SSR_UNAVAILABLE');
      }

      const permResult = await source.requestPermission?.();
      expect(permResult?.ok).toBe(false);
      if (permResult && !permResult.ok) {
        expect(permResult.error.code).toBe('SSR_UNAVAILABLE');
      }
    });

    it('returns INSECURE_CONTEXT when win.isSecureContext is false', () => {
      const win = createTestWindow({ isSecureContext: false });
      const source = createBrowserSensorSource({ win });
      const { handlers } = createHandlers();

      const result = source.start(handlers);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INSECURE_CONTEXT');
      }
    });

    it('returns SENSORS_UNSUPPORTED when no motion, orientation, or generic sensors exist', () => {
      const win = createTestWindow({
        isSecureContext: true,
        hasDeviceMotion: false,
        hasDeviceOrientation: false,
      });
      const source = createBrowserSensorSource({ win });
      const { handlers } = createHandlers();

      const result = source.start(handlers);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('SENSORS_UNSUPPORTED');
      }
    });

    it('delegates requestPermission to requestSensorPermission with win', async () => {
      const requestMotion = vi.fn(async () => 'granted' as const);
      const win = createTestWindow({
        hasDeviceMotion: false,
        hasDeviceOrientation: false,
        extra: {
          DeviceMotionEvent: { requestPermission: requestMotion },
        },
      });
      const source = createBrowserSensorSource({ win });

      const result = await source.requestPermission?.();
      expect(result).toEqual({ ok: true, value: 'granted' });
      expect(requestMotion).toHaveBeenCalledTimes(1);
    });
  });

  describe('devicemotion & deviceorientation', () => {
    it('emits MotionSample and preserves null rotationRate on gyro-less devices', () => {
      const win = createTestWindow();
      const source = createBrowserSensorSource({ win });
      const { handlers, motions } = createHandlers();

      expect(source.start(handlers)).toEqual({ ok: true, value: undefined });

      dispatchDeviceMotion(win, {
        acceleration: { x: 1.5, y: -2.0, z: 4.5 },
        accelerationIncludingGravity: { x: 1.5, y: -2.0, z: 14.31 },
        rotationRate: null,
        interval: 16,
      });

      expect(motions).toHaveLength(1);
      expect(motions[0]).toMatchObject({
        acceleration: { x: 1.5, y: -2.0, z: 4.5 },
        accelerationIncludingGravity: { x: 1.5, y: -2.0, z: 14.31 },
        rotationRate: null,
        intervalMs: 16,
      });
      expect(typeof motions[0]?.timestamp).toBe('number');
    });

    it('converts sub-millisecond DeviceMotionEvent.interval values from seconds to ms', () => {
      const win = createTestWindow();
      const source = createBrowserSensorSource({ win });
      const { handlers, motions } = createHandlers();

      expect(source.start(handlers)).toEqual({ ok: true, value: undefined });

      dispatchDeviceMotion(win, {
        acceleration: { x: 0, y: 0, z: 0 },
        accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        rotationRate: { alpha: 0, beta: 100, gamma: 0 },
        interval: 0.016,
      });

      expect(motions).toHaveLength(1);
      expect(motions[0]?.intervalMs).toBeCloseTo(16, 4);
    });

    it('remaps acceleration and rotationRate across screen angles 0, 90, 180, 270, and -90', () => {
      const screen = { orientation: { angle: 0 } };
      const win = createTestWindow({
        extra: { screen },
      });
      const source = createBrowserSensorSource({ win });
      const { handlers, motions } = createHandlers();

      source.start(handlers);

      const sample = {
        acceleration: { x: 2, y: 5, z: 9 },
        accelerationIncludingGravity: { x: 3, y: 7, z: 19 },
        rotationRate: { alpha: 10, beta: 20, gamma: 30 },
        interval: 16,
      };

      screen.orientation.angle = 0;
      dispatchDeviceMotion(win, sample);
      expect(motions[0]).toMatchObject({
        acceleration: { x: 2, y: 5, z: 9 },
        accelerationIncludingGravity: { x: 3, y: 7, z: 19 },
        rotationRate: { alpha: 10, beta: 20, gamma: 30 },
      });

      screen.orientation.angle = 90;
      dispatchDeviceMotion(win, sample);
      expect(motions[1]).toMatchObject({
        acceleration: { x: -5, y: 2, z: 9 },
        accelerationIncludingGravity: { x: -7, y: 3, z: 19 },
        rotationRate: { alpha: -20, beta: 10, gamma: 30 },
      });

      screen.orientation.angle = 180;
      dispatchDeviceMotion(win, sample);
      expect(motions[2]).toMatchObject({
        acceleration: { x: -2, y: -5, z: 9 },
        accelerationIncludingGravity: { x: -3, y: -7, z: 19 },
        rotationRate: { alpha: -10, beta: -20, gamma: 30 },
      });

      screen.orientation.angle = 270;
      dispatchDeviceMotion(win, sample);
      expect(motions[3]).toMatchObject({
        acceleration: { x: 5, y: -2, z: 9 },
        accelerationIncludingGravity: { x: 7, y: -3, z: 19 },
        rotationRate: { alpha: 20, beta: -10, gamma: 30 },
      });

      screen.orientation.angle = -90;
      dispatchDeviceMotion(win, sample);
      expect(motions[4]).toMatchObject({
        acceleration: { x: 5, y: -2, z: 9 },
        accelerationIncludingGravity: { x: 7, y: -3, z: 19 },
        rotationRate: { alpha: 20, beta: -10, gamma: 30 },
      });
    });

    it('emits OrientationSample from deviceorientation events', () => {
      const win = createTestWindow();
      const source = createBrowserSensorSource({ win });
      const { handlers, orientations } = createHandlers();

      source.start(handlers);

      dispatchDeviceOrientation(win, {
        alpha: 120,
        beta: 35,
        gamma: -15,
        absolute: true,
      });

      expect(orientations).toHaveLength(1);
      expect(orientations[0]).toMatchObject({
        alpha: 120,
        beta: 35,
        gamma: -15,
        absolute: true,
      });
      expect(typeof orientations[0]?.timestamp).toBe('number');

      dispatchDeviceOrientation(win, {
        alpha: null,
        beta: null,
        gamma: null,
        absolute: false,
      });
      expect(orientations[1]).toMatchObject({
        alpha: null,
        beta: null,
        gamma: null,
        absolute: false,
      });
    });
  });

  describe('Generic Sensor API progressive enhancement', () => {
    it('consumes Gyroscope (rad/s -> deg/s), LinearAccelerationSensor, and GravitySensor without duplicate devicemotion emissions', () => {
      const sensorOptions: Array<unknown> = [];
      let gyroInstance: MockSensor | undefined;
      let linearInstance: MockSensor | undefined;
      let gravityInstance: MockSensor | undefined;

      class MockSensor extends EventTarget {
        x: number | null = 0;
        y: number | null = 0;
        z: number | null = 0;
        timestamp = 100;
        started = false;
        stopped = false;
        constructor(options?: { frequency?: number }) {
          super();
          sensorOptions.push(options);
        }
        start(): void {
          this.started = true;
        }
        stop(): void {
          this.stopped = true;
        }
      }

      class MockGyroscope extends MockSensor {
        constructor(options?: { frequency?: number }) {
          super(options);
          gyroInstance = this;
        }
      }

      class MockLinearAccelerationSensor extends MockSensor {
        constructor(options?: { frequency?: number }) {
          super(options);
          linearInstance = this;
        }
      }

      class MockGravitySensor extends MockSensor {
        constructor(options?: { frequency?: number }) {
          super(options);
          gravityInstance = this;
        }
      }

      const win = createTestWindow({
        angle: 90,
        extra: {
          Gyroscope: MockGyroscope,
          LinearAccelerationSensor: MockLinearAccelerationSensor,
          GravitySensor: MockGravitySensor,
        },
      });

      const source = createBrowserSensorSource({ win, preferGenericSensors: true });
      const { handlers, motions, errors } = createHandlers();

      expect(source.start(handlers)).toEqual({ ok: true, value: undefined });
      expect(sensorOptions).toEqual([{ frequency: 60 }, { frequency: 60 }, { frequency: 60 }]);
      expect(gyroInstance?.started).toBe(true);
      expect(linearInstance?.started).toBe(true);
      expect(gravityInstance?.started).toBe(true);

      // devicemotion should NOT cause duplicate emissions when generic sensors are active
      dispatchDeviceMotion(win, {
        acceleration: { x: 99, y: 99, z: 99 },
        accelerationIncludingGravity: { x: 99, y: 99, z: 99 },
        rotationRate: { alpha: 99, beta: 99, gamma: 99 },
      });
      expect(motions).toHaveLength(0);

      if (!gyroInstance || !linearInstance || !gravityInstance) {
        throw new Error('Expected generic sensor instances to be constructed');
      }

      gravityInstance.x = 0;
      gravityInstance.y = 0;
      gravityInstance.z = 9.81;
      gravityInstance.timestamp = 200;
      gravityInstance.dispatchEvent(new Event('reading'));

      linearInstance.x = 2;
      linearInstance.y = 3;
      linearInstance.z = 5;
      linearInstance.timestamp = 216;
      linearInstance.dispatchEvent(new Event('reading'));

      gyroInstance.x = Math.PI; // 180 deg/s -> alpha (device)
      gyroInstance.y = Math.PI / 2; // 90 deg/s -> beta (device)
      gyroInstance.z = Math.PI / 4; // 45 deg/s -> gamma (device)
      gyroInstance.timestamp = 232;
      gyroInstance.dispatchEvent(new Event('reading'));

      expect(motions).toHaveLength(3);
      const latest = motions[2];
      // Screen angle is 90 deg: (x, y) -> (-y, x); (alpha, beta) -> (-beta, alpha)
      expect(latest?.acceleration).toEqual({ x: -3, y: 2, z: 5 });
      expect(latest?.accelerationIncludingGravity).toEqual({ x: -3, y: 2, z: 14.81 });
      expect(latest?.rotationRate?.alpha).toBeCloseTo(-90, 5);
      expect(latest?.rotationRate?.beta).toBeCloseTo(180, 5);
      expect(latest?.rotationRate?.gamma).toBeCloseTo(45, 5);
      expect(latest?.timestamp).toBe(232);
      expect(errors).toHaveLength(0);

      source.stop();
      expect(gyroInstance.stopped).toBe(true);
      expect(linearInstance.stopped).toBe(true);
      expect(gravityInstance.stopped).toBe(true);
    });

    it('falls back cleanly to devicemotion without emitting onError when generic sensor constructor throws', () => {
      class ThrowingGyroscope {
        constructor() {
          throw new DOMException('Permissions policy blocked', 'SecurityError');
        }
      }

      const win = createTestWindow({
        extra: {
          Gyroscope: ThrowingGyroscope,
        },
      });

      const source = createBrowserSensorSource({ win, preferGenericSensors: true });
      const { handlers, motions, errors } = createHandlers();

      expect(source.start(handlers)).toEqual({ ok: true, value: undefined });
      expect(errors).toHaveLength(0);

      dispatchDeviceMotion(win, {
        acceleration: { x: 1, y: 2, z: 3 },
        accelerationIncludingGravity: { x: 1, y: 2, z: 12.81 },
        rotationRate: { alpha: 5, beta: 10, gamma: 15 },
      });

      expect(motions).toHaveLength(1);
      expect(motions[0]?.rotationRate).toEqual({ alpha: 5, beta: 10, gamma: 15 });
    });

    it('falls back cleanly to devicemotion on async generic sensor SecurityError event', () => {
      let gyroInstance: (EventTarget & { start(): void; stop(): void }) | undefined;
      class MockGyro extends EventTarget {
        constructor() {
          super();
          gyroInstance = this;
        }
        start(): void {}
        stop(): void {}
      }

      const win = createTestWindow({
        extra: {
          Gyroscope: MockGyro,
        },
      });

      const source = createBrowserSensorSource({ win, preferGenericSensors: true });
      const { handlers, motions, errors } = createHandlers();

      source.start(handlers);

      const errEvent = Object.assign(new Event('error'), {
        error: new DOMException('Blocked', 'SecurityError'),
      });
      gyroInstance?.dispatchEvent(errEvent);

      expect(errors).toHaveLength(0);

      dispatchDeviceMotion(win, {
        acceleration: { x: 4, y: 5, z: 6 },
        accelerationIncludingGravity: null,
        rotationRate: null,
      });

      expect(motions).toHaveLength(1);
      expect(motions[0]?.acceleration).toEqual({ x: 4, y: 5, z: 6 });
    });

    it('emits onError when generic sensor throws and no devicemotion fallback exists', () => {
      class ThrowingGyroscope {
        constructor() {
          throw new DOMException('Blocked by policy', 'SecurityError');
        }
      }

      const win = createTestWindow({
        hasDeviceMotion: false,
        hasDeviceOrientation: false,
        extra: {
          Gyroscope: ThrowingGyroscope,
        },
      });

      const source = createBrowserSensorSource({ win, preferGenericSensors: true });
      const { handlers, errors } = createHandlers();

      source.start(handlers);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe('POLICY_BLOCKED');
    });
  });

  describe('PointerEvent thumb-clutch tracking', () => {
    it("in 'optional' mode, cancels quick taps before holdDelayMs without emitting clutch events", () => {
      const win = createTestWindow({ innerWidth: 400 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'optional', holdDelayMs: 140 },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);

      const root = win.document.documentElement;
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 100 }),
      );
      vi.advanceTimersByTime(100);
      root.dispatchEvent(
        createPointerEvent('pointerup', { pointerId: 1, clientX: 50, clientY: 100 }),
      );
      vi.advanceTimersByTime(100);

      expect(clutches).toHaveLength(0);
    });

    it("in 'optional' mode, cancels pending clutch when pointer moves > 10px", () => {
      const win = createTestWindow({ innerWidth: 400 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'optional', holdDelayMs: 140 },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);

      const root = win.document.documentElement;
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 100 }),
      );
      vi.advanceTimersByTime(60);
      root.dispatchEvent(
        createPointerEvent('pointermove', { pointerId: 1, clientX: 62, clientY: 100 }),
      );
      vi.advanceTimersByTime(200);
      root.dispatchEvent(
        createPointerEvent('pointerup', { pointerId: 1, clientX: 62, clientY: 100 }),
      );

      expect(clutches).toHaveLength(0);
    });

    it("in 'optional' mode, engages after holdDelayMs (even with <= 10px jitter) and releases cleanly", () => {
      const win = createTestWindow({ innerWidth: 400 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'optional', holdDelayMs: 140 },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);

      const root = win.document.documentElement;
      root.dispatchEvent(
        createPointerEvent('pointerdown', {
          pointerId: 7,
          clientX: 320,
          clientY: 200,
          width: 12,
          height: 15,
        }),
      );
      vi.advanceTimersByTime(70);
      root.dispatchEvent(
        createPointerEvent('pointermove', { pointerId: 7, clientX: 325, clientY: 204 }),
      );
      vi.advanceTimersByTime(70);

      expect(clutches).toHaveLength(1);
      expect(clutches[0]).toMatchObject({
        active: true,
        pointerId: 7,
        clientX: 325,
        clientY: 204,
        contactArea: 180,
        handedness: 'right',
      });

      root.dispatchEvent(
        createPointerEvent('pointerup', { pointerId: 7, clientX: 326, clientY: 205 }),
      );

      expect(clutches).toHaveLength(2);
      expect(clutches[1]).toMatchObject({
        active: false,
        pointerId: null,
        clientX: 326,
        clientY: 205,
        contactArea: 0,
        handedness: 'right',
      });
    });

    it('blocks user-select while clutch is active and restores prior inline styles on release and stop', () => {
      const win = createTestWindow({ innerWidth: 400 });
      const root = win.document.documentElement;
      root.style.setProperty('user-select', 'text');
      const setPropSpy = vi.spyOn(root.style, 'setProperty');
      const removePropSpy = vi.spyOn(root.style, 'removeProperty');

      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'optional', holdDelayMs: 140 },
      });
      const { handlers } = createHandlers();
      source.start(handlers);

      // Not blocked immediately on pointerdown in 'optional' mode
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 11, clientX: 200, clientY: 500 }),
      );
      expect(root.style.getPropertyValue('user-select')).toBe('text');

      // Blocked once holdDelayMs fires
      vi.advanceTimersByTime(140);
      expect(root.style.getPropertyValue('user-select')).toBe('none');
      expect(setPropSpy).toHaveBeenCalledWith('user-select', 'none');
      expect(setPropSpy).toHaveBeenCalledWith('-webkit-user-select', 'none');
      expect(setPropSpy).toHaveBeenCalledWith('-webkit-touch-callout', 'none');

      // Restored on pointerup
      root.dispatchEvent(
        createPointerEvent('pointerup', { pointerId: 11, clientX: 200, clientY: 500 }),
      );
      expect(root.style.getPropertyValue('user-select')).toBe('text');
      expect(removePropSpy).toHaveBeenCalledWith('-webkit-user-select');
      expect(removePropSpy).toHaveBeenCalledWith('-webkit-touch-callout');

      // Also restored if source.stop() is called while clutched
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 12, clientX: 200, clientY: 500 }),
      );
      vi.advanceTimersByTime(140);
      expect(root.style.getPropertyValue('user-select')).toBe('none');
      source.stop();
      expect(root.style.getPropertyValue('user-select')).toBe('text');
    });

    it("in 'required' mode, engages immediately, infers left/right/unknown handedness and contactArea", () => {
      const win = createTestWindow({ innerWidth: 500 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'required' },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);
      const root = win.document.documentElement;

      // Left (< 200)
      root.dispatchEvent(
        createPointerEvent('pointerdown', {
          pointerId: 1,
          clientX: 100,
          clientY: 50,
          width: 10,
          height: 20,
        }),
      );
      expect(clutches[0]).toMatchObject({
        active: true,
        pointerId: 1,
        handedness: 'left',
        contactArea: 200,
      });

      // Secondary pointer ignored while clutching
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 2, isPrimary: false, clientX: 400 }),
      );
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 3, isPrimary: true, clientX: 400 }),
      );
      expect(clutches).toHaveLength(1);

      root.dispatchEvent(
        createPointerEvent('pointercancel', { pointerId: 1, clientX: 105, clientY: 55 }),
      );
      expect(clutches).toHaveLength(2);
      expect(clutches[1]).toMatchObject({
        active: false,
        pointerId: null,
        contactArea: 0,
        handedness: 'left',
      });

      // Unknown (between 200 and 300)
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 4, clientX: 250, clientY: 80 }),
      );
      expect(clutches[2]).toMatchObject({
        active: true,
        pointerId: 4,
        handedness: 'unknown',
        contactArea: 1,
      });
      root.dispatchEvent(
        createPointerEvent('pointerup', { pointerId: 4, clientX: 250, clientY: 80 }),
      );

      // Right (> 300)
      root.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 5, clientX: 450, clientY: 90 }),
      );
      expect(clutches[4]).toMatchObject({
        active: true,
        pointerId: 5,
        handedness: 'right',
      });
    });

    it('ignores mouse right-click and non-primary pointers, and attaches listeners with passive: true', () => {
      const win = createTestWindow({ innerWidth: 400 });
      const pad = win.document.createElement('div');
      pad.id = 'clutch-pad';
      win.document.body.appendChild(pad);

      const addSpy = vi.spyOn(pad, 'addEventListener');
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'required', root: '#clutch-pad' },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);

      expect(addSpy).toHaveBeenCalledWith('pointerdown', expect.any(Function), { passive: true });
      expect(addSpy).toHaveBeenCalledWith('pointermove', expect.any(Function), { passive: true });
      expect(addSpy).toHaveBeenCalledWith('pointerup', expect.any(Function), { passive: true });
      expect(addSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function), { passive: true });

      pad.dispatchEvent(
        createPointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'mouse',
          button: 2,
          clientX: 50,
        }),
      );
      pad.dispatchEvent(
        createPointerEvent('pointerdown', { pointerId: 2, isPrimary: false, clientX: 50 }),
      );
      expect(clutches).toHaveLength(0);

      pad.dispatchEvent(
        createPointerEvent('pointerdown', {
          pointerId: 3,
          pointerType: 'mouse',
          button: 0,
          clientX: 50,
        }),
      );
      expect(clutches).toHaveLength(1);
      expect(clutches[0]?.pointerId).toBe(3);
    });

    it("in 'disabled' mode, ignores pointer events", () => {
      const win = createTestWindow({ innerWidth: 400 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'disabled' },
      });
      const { handlers, clutches } = createHandlers();

      source.start(handlers);

      const root = win.document.documentElement;
      root.dispatchEvent(createPointerEvent('pointerdown', { pointerId: 1, clientX: 50 }));
      vi.advanceTimersByTime(300);
      root.dispatchEvent(createPointerEvent('pointerup', { pointerId: 1, clientX: 50 }));

      expect(clutches).toHaveLength(0);
    });
  });

  describe('lifecycle stop() & restart', () => {
    it('stop() removes all listeners, cancels pending clutch timer, and prevents further emissions', () => {
      const win = createTestWindow({ innerWidth: 400 });
      const source = createBrowserSensorSource({
        win,
        clutch: { mode: 'optional', holdDelayMs: 140 },
      });
      const { handlers, motions, orientations, clutches } = createHandlers();

      source.start(handlers);

      const root = win.document.documentElement;
      root.dispatchEvent(createPointerEvent('pointerdown', { pointerId: 1, clientX: 50 }));

      source.stop();

      vi.advanceTimersByTime(300);
      dispatchDeviceMotion(win, {
        acceleration: { x: 1, y: 2, z: 3 },
        accelerationIncludingGravity: null,
        rotationRate: { alpha: 1, beta: 2, gamma: 3 },
      });
      dispatchDeviceOrientation(win, { alpha: 10, beta: 20, gamma: 30, absolute: false });
      root.dispatchEvent(createPointerEvent('pointerup', { pointerId: 1, clientX: 50 }));

      expect(motions).toHaveLength(0);
      expect(orientations).toHaveLength(0);
      expect(clutches).toHaveLength(0);
    });

    it('calling start() again stops previous listeners before attaching new ones', () => {
      const win = createTestWindow();
      const source = createBrowserSensorSource({ win });
      const first = createHandlers();
      const second = createHandlers();

      source.start(first.handlers);
      source.start(second.handlers);

      dispatchDeviceMotion(win, {
        acceleration: { x: 1, y: 0, z: 0 },
        accelerationIncludingGravity: null,
        rotationRate: null,
      });

      expect(first.motions).toHaveLength(0);
      expect(second.motions).toHaveLength(1);
    });
  });
});
