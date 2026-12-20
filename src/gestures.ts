import type { GestureRecognizer, GestureThresholds } from './types.js';

export function createGestureRecognizer(_options?: GestureThresholds): GestureRecognizer {
  return {
    pushMotion() {
      return [];
    },
    pushOrientation() {
      return [];
    },
    setClutched() {},
    isDegradedGyro() {
      return false;
    },
    recalibrate() {},
    reset() {},
  };
}
