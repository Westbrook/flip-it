import { describe, expect, it } from 'vitest';
import { createFlipIt, detectCapabilities } from '../src/index.js';

describe('scaffold stub', () => {
  it('exports createFlipIt and detectCapabilities', () => {
    expect(typeof detectCapabilities).toBe('function');
    const ctrl = createFlipIt();
    expect(ctrl.getState().status).toBe('idle');
    ctrl.destroy();
  });
});
