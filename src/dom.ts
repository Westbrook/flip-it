import type { DomNavigator, NavigatorOptions } from './types.js';

export function triggerHaptic(_pattern: 'step' | 'activate' | 'error'): void {}

export function createDomNavigator(_options?: NavigatorOptions): DomNavigator {
  return {
    refresh() {
      return [];
    },
    step() {
      return null;
    },
    stepRegion() {
      return null;
    },
    snapToTilt() {
      return null;
    },
    activateCurrent() {
      return null;
    },
    dismissCurrent() {
      return false;
    },
    hasDismissibleLayer() {
      return false;
    },
    scroll() {},
    getCurrent() {
      return null;
    },
    getRoot() {
      return null;
    },
    destroy() {},
  };
}
