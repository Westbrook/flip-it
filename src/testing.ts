import type { FlipResult, VirtualSensorSource } from './types.js';

export function createVirtualSensorSource(_options?: {
  permissionResult?: FlipResult<'granted'>;
}): VirtualSensorSource {
  return {
    start() {
      return { ok: true, value: undefined };
    },
    stop() {},
    emitMotion() {},
    emitOrientation() {},
    emitClutch() {},
    simulateGesture() {},
  };
}
