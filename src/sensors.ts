import type { BrowserSensorSourceOptions, SensorSource } from './types.js';

export function createBrowserSensorSource(_options?: BrowserSensorSourceOptions): SensorSource {
  return {
    start() {
      return { ok: true, value: undefined };
    },
    stop() {},
  };
}
