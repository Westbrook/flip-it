import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectCapabilities, requestSensorPermission } from '../src/capabilities.js';

function createMockWindow(overrides: Record<string, unknown>): Window {
  return overrides as unknown as Window;
}

describe('detectCapabilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns all false in SSR / bare Node when window is undefined', () => {
    expect(detectCapabilities()).toEqual({
      isBrowser: false,
      isSecureContext: false,
      hasDeviceMotion: false,
      hasDeviceOrientation: false,
      hasGenericSensors: false,
      requiresPermissionPrompt: false,
      hasVibration: false,
      hasWakeLock: false,
    });

    expect(detectCapabilities(undefined)).toEqual({
      isBrowser: false,
      isSecureContext: false,
      hasDeviceMotion: false,
      hasDeviceOrientation: false,
      hasGenericSensors: false,
      requiresPermissionPrompt: false,
      hasVibration: false,
      hasWakeLock: false,
    });
  });

  it('uses global window when win argument is omitted in browser-like globals', () => {
    vi.stubGlobal('window', {
      isSecureContext: true,
      DeviceMotionEvent: class {},
      navigator: { vibrate: () => true },
    });

    expect(detectCapabilities()).toEqual({
      isBrowser: true,
      isSecureContext: true,
      hasDeviceMotion: true,
      hasDeviceOrientation: false,
      hasGenericSensors: false,
      requiresPermissionPrompt: false,
      hasVibration: true,
      hasWakeLock: false,
    });
  });

  it('detects insecure context and missing sensors', () => {
    const win = createMockWindow({ isSecureContext: false });

    expect(detectCapabilities(win)).toEqual({
      isBrowser: true,
      isSecureContext: false,
      hasDeviceMotion: false,
      hasDeviceOrientation: false,
      hasGenericSensors: false,
      requiresPermissionPrompt: false,
      hasVibration: false,
      hasWakeLock: false,
    });
  });

  it('detects DeviceMotionEvent, DeviceOrientationEvent, and requiresPermissionPrompt', () => {
    const motionOnlyPrompt = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: { requestPermission: async () => 'granted' },
    });
    expect(detectCapabilities(motionOnlyPrompt)).toMatchObject({
      isBrowser: true,
      isSecureContext: true,
      hasDeviceMotion: true,
      hasDeviceOrientation: false,
      requiresPermissionPrompt: true,
    });

    const orientationOnlyPrompt = createMockWindow({
      isSecureContext: true,
      DeviceOrientationEvent: { requestPermission: async () => 'granted' },
    });
    expect(detectCapabilities(orientationOnlyPrompt)).toMatchObject({
      isBrowser: true,
      isSecureContext: true,
      hasDeviceMotion: false,
      hasDeviceOrientation: true,
      requiresPermissionPrompt: true,
    });

    const legacySensors = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: class {},
      DeviceOrientationEvent: class {},
    });
    expect(detectCapabilities(legacySensors)).toMatchObject({
      hasDeviceMotion: true,
      hasDeviceOrientation: true,
      requiresPermissionPrompt: false,
    });
  });

  it('detects generic sensors across all supported constructors', () => {
    for (const sensorName of [
      'Gyroscope',
      'Accelerometer',
      'LinearAccelerationSensor',
      'GravitySensor',
    ]) {
      const win = createMockWindow({
        isSecureContext: true,
        [sensorName]: class {},
      });
      expect(detectCapabilities(win).hasGenericSensors).toBe(true);
    }
  });

  it('detects navigator.vibrate availability', () => {
    const withVibrate = createMockWindow({
      isSecureContext: true,
      navigator: { vibrate: () => true },
    });
    expect(detectCapabilities(withVibrate).hasVibration).toBe(true);

    const withoutVibrate = createMockWindow({
      isSecureContext: true,
      navigator: {},
    });
    expect(detectCapabilities(withoutVibrate).hasVibration).toBe(false);
  });

  it('detects navigator.wakeLock.request availability', () => {
    const withWakeLock = createMockWindow({
      isSecureContext: true,
      navigator: { wakeLock: { request: async () => ({ release: async () => {} }) } },
    });
    expect(detectCapabilities(withWakeLock).hasWakeLock).toBe(true);

    const withoutWakeLock = createMockWindow({
      isSecureContext: true,
      navigator: {},
    });
    expect(detectCapabilities(withoutWakeLock).hasWakeLock).toBe(false);
  });
});

describe('requestSensorPermission', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns SSR_UNAVAILABLE when no window is available', async () => {
    const result = await requestSensorPermission();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('SSR_UNAVAILABLE');
    }
  });

  it('returns INSECURE_CONTEXT when isSecureContext is false', async () => {
    const win = createMockWindow({
      isSecureContext: false,
      DeviceMotionEvent: class {},
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INSECURE_CONTEXT');
    }
  });

  it('returns SENSORS_UNSUPPORTED when no motion, orientation, or generic sensors exist', async () => {
    const win = createMockWindow({
      isSecureContext: true,
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('SENSORS_UNSUPPORTED');
    }
  });

  it('auto-grants on legacy browsers without requestPermission', async () => {
    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: class {},
      DeviceOrientationEvent: class {},
    });

    const result = await requestSensorPermission({ win });
    expect(result).toEqual({ ok: true, value: 'granted' });
  });

  it('auto-grants when only generic sensors exist without requestPermission', async () => {
    const win = createMockWindow({
      isSecureContext: true,
      Gyroscope: class {},
    });

    const result = await requestSensorPermission({ win });
    expect(result).toEqual({ ok: true, value: 'granted' });
  });

  it('grants when DeviceMotionEvent and DeviceOrientationEvent requestPermission return granted', async () => {
    const requestMotion = vi.fn(async () => 'granted' as const);
    const requestOrientation = vi.fn(async () => 'granted' as const);

    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: { requestPermission: requestMotion },
      DeviceOrientationEvent: { requestPermission: requestOrientation },
    });

    const result = await requestSensorPermission({ win });
    expect(result).toEqual({ ok: true, value: 'granted' });
    expect(requestMotion).toHaveBeenCalledTimes(1);
    expect(requestMotion).toHaveBeenCalledWith();
    expect(requestOrientation).toHaveBeenCalledTimes(1);
    expect(requestOrientation).toHaveBeenCalledWith();
  });

  it('forwards absolute option to DeviceOrientationEvent.requestPermission when provided', async () => {
    const requestMotion = vi.fn(async () => 'granted' as const);
    const requestOrientation = vi.fn(async (_absolute?: boolean) => 'granted' as const);

    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: { requestPermission: requestMotion },
      DeviceOrientationEvent: { requestPermission: requestOrientation },
    });

    const result = await requestSensorPermission({ win, absolute: true });
    expect(result).toEqual({ ok: true, value: 'granted' });
    expect(requestOrientation).toHaveBeenCalledWith(true);
  });

  it('returns PERMISSION_DENIED when DeviceMotionEvent.requestPermission returns denied', async () => {
    const requestMotion = vi.fn(async () => 'denied' as const);
    const requestOrientation = vi.fn(async () => 'granted' as const);

    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: { requestPermission: requestMotion },
      DeviceOrientationEvent: { requestPermission: requestOrientation },
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PERMISSION_DENIED');
    }
  });

  it('returns PERMISSION_DENIED when DeviceOrientationEvent.requestPermission returns denied', async () => {
    const requestMotion = vi.fn(async () => 'granted' as const);
    const requestOrientation = vi.fn(async () => 'denied' as const);

    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: { requestPermission: requestMotion },
      DeviceOrientationEvent: { requestPermission: requestOrientation },
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PERMISSION_DENIED');
    }
  });

  it('maps NotAllowedError to USER_ACTIVATION_REQUIRED and preserves cause', async () => {
    const err = new DOMException('Must be handling a user gesture', 'NotAllowedError');
    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: {
        requestPermission: vi.fn(async () => {
          throw err;
        }),
      },
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('USER_ACTIVATION_REQUIRED');
      expect(result.error.cause).toBe(err);
    }
  });

  it('maps SecurityError to POLICY_BLOCKED and preserves cause', async () => {
    const err = new DOMException('Blocked by permissions policy', 'SecurityError');
    const win = createMockWindow({
      isSecureContext: true,
      DeviceOrientationEvent: {
        requestPermission: vi.fn(async () => {
          throw err;
        }),
      },
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('POLICY_BLOCKED');
      expect(result.error.cause).toBe(err);
    }
  });

  it('maps generic thrown errors to PERMISSION_DENIED and preserves cause', async () => {
    const err = new Error('Unexpected sensor failure');
    const win = createMockWindow({
      isSecureContext: true,
      DeviceMotionEvent: {
        requestPermission: vi.fn(async () => {
          throw err;
        }),
      },
    });

    const result = await requestSensorPermission({ win });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PERMISSION_DENIED');
      expect(result.error.message).toBe('Unexpected sensor failure');
      expect(result.error.cause).toBe(err);
    }
  });
});
