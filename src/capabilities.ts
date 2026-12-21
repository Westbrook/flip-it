import type { FlipResult, SensorCapabilities } from './types.js';

type SensorPermissionState = 'granted' | 'denied' | (string & {});

interface DeviceMotionConstructorLike {
  requestPermission?: () => Promise<SensorPermissionState>;
}

interface DeviceOrientationConstructorLike {
  requestPermission?: (absolute?: boolean) => Promise<SensorPermissionState>;
}

interface NavigatorWithVibrateLike {
  readonly vibrate?: unknown;
  readonly wakeLock?: { readonly request?: unknown };
}

interface WindowLike {
  readonly isSecureContext?: unknown;
  readonly DeviceMotionEvent?: DeviceMotionConstructorLike;
  readonly DeviceOrientationEvent?: DeviceOrientationConstructorLike;
  readonly navigator?: NavigatorWithVibrateLike;
}

function resolveWindow(win?: Window): Window | undefined {
  return win ?? (typeof window !== 'undefined' ? window : undefined);
}

function asWindowLike(win: Window): WindowLike {
  return win as unknown as WindowLike;
}

function getErrorName(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { readonly name: unknown }).name;
    return typeof name === 'string' ? name : undefined;
  }
  return undefined;
}

/**
 * Inspects the runtime environment for browser sensor, permission, and vibration capabilities.
 * Safe to call in SSR/Node environments where `window` is unavailable.
 */
export function detectCapabilities(win?: Window): SensorCapabilities {
  const resolvedWin = resolveWindow(win);
  if (!resolvedWin) {
    return {
      isBrowser: false,
      isSecureContext: false,
      hasDeviceMotion: false,
      hasDeviceOrientation: false,
      hasGenericSensors: false,
      requiresPermissionPrompt: false,
      hasVibration: false,
      hasWakeLock: false,
    };
  }

  const winLike = asWindowLike(resolvedWin);

  return {
    isBrowser: true,
    isSecureContext: Boolean(winLike.isSecureContext),
    hasDeviceMotion: 'DeviceMotionEvent' in resolvedWin,
    hasDeviceOrientation: 'DeviceOrientationEvent' in resolvedWin,
    hasGenericSensors:
      'Gyroscope' in resolvedWin ||
      'Accelerometer' in resolvedWin ||
      'LinearAccelerationSensor' in resolvedWin ||
      'GravitySensor' in resolvedWin,
    requiresPermissionPrompt:
      typeof winLike.DeviceMotionEvent?.requestPermission === 'function' ||
      typeof winLike.DeviceOrientationEvent?.requestPermission === 'function',
    hasVibration: typeof winLike.navigator?.vibrate === 'function',
    hasWakeLock: typeof winLike.navigator?.wakeLock?.request === 'function',
  };
}

/**
 * Requests device motion/orientation sensor permissions when required by the platform.
 * Never throws; returns a typed `FlipResult<'granted'>`.
 */
export async function requestSensorPermission(options?: {
  readonly absolute?: boolean;
  readonly win?: Window;
}): Promise<FlipResult<'granted'>> {
  const resolvedWin = resolveWindow(options?.win);
  if (!resolvedWin) {
    return {
      ok: false,
      error: {
        code: 'SSR_UNAVAILABLE',
        message: 'Cannot request sensor permissions without a browser Window.',
      },
    };
  }

  const caps = detectCapabilities(resolvedWin);
  if (!caps.isSecureContext) {
    return {
      ok: false,
      error: {
        code: 'INSECURE_CONTEXT',
        message: 'Motion and orientation sensors require a secure context (HTTPS).',
      },
    };
  }

  if (!caps.hasDeviceMotion && !caps.hasDeviceOrientation && !caps.hasGenericSensors) {
    return {
      ok: false,
      error: {
        code: 'SENSORS_UNSUPPORTED',
        message: 'Device motion, orientation, and generic sensor APIs are not supported.',
      },
    };
  }

  const winLike = asWindowLike(resolvedWin);
  const motionEvent = winLike.DeviceMotionEvent;
  const orientationEvent = winLike.DeviceOrientationEvent;
  const hasMotionPrompt = typeof motionEvent?.requestPermission === 'function';
  const hasOrientationPrompt = typeof orientationEvent?.requestPermission === 'function';

  if (!hasMotionPrompt && !hasOrientationPrompt) {
    return { ok: true, value: 'granted' };
  }

  try {
    if (hasMotionPrompt && motionEvent?.requestPermission) {
      const motionState = await motionEvent.requestPermission();
      if (motionState !== 'granted') {
        return {
          ok: false,
          error: {
            code: 'PERMISSION_DENIED',
            message: `DeviceMotionEvent permission was denied (state: ${String(motionState)}).`,
          },
        };
      }
    }

    if (hasOrientationPrompt && orientationEvent?.requestPermission) {
      const orientationState =
        options?.absolute !== undefined
          ? await orientationEvent.requestPermission(options.absolute)
          : await orientationEvent.requestPermission();
      if (orientationState !== 'granted') {
        return {
          ok: false,
          error: {
            code: 'PERMISSION_DENIED',
            message: `DeviceOrientationEvent permission was denied (state: ${String(orientationState)}).`,
          },
        };
      }
    }

    return { ok: true, value: 'granted' };
  } catch (err: unknown) {
    const errorName = getErrorName(err);
    if (errorName === 'NotAllowedError') {
      return {
        ok: false,
        error: {
          code: 'USER_ACTIVATION_REQUIRED',
          message: 'Sensor permission request requires a user activation gesture.',
          cause: err,
        },
      };
    }

    if (errorName === 'SecurityError') {
      return {
        ok: false,
        error: {
          code: 'POLICY_BLOCKED',
          message: 'Sensor access is blocked by document policy or security context.',
          cause: err,
        },
      };
    }

    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message:
          err instanceof Error && err.message ? err.message : 'Sensor permission request failed.',
        cause: err,
      },
    };
  }
}
