import type { FlipResult, SensorCapabilities } from './types.js';

export function detectCapabilities(_win?: Window): SensorCapabilities {
  return {
    isBrowser: false,
    isSecureContext: false,
    hasDeviceMotion: false,
    hasDeviceOrientation: false,
    hasGenericSensors: false,
    requiresPermissionPrompt: false,
    hasVibration: false,
  };
}

export async function requestSensorPermission(_options?: {
  readonly absolute?: boolean;
  readonly win?: Window;
}): Promise<FlipResult<'granted'>> {
  return {
    ok: false,
    error: { code: 'SSR_UNAVAILABLE', message: 'Not implemented yet' },
  };
}
