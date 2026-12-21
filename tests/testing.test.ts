import { describe, expect, it, vi } from 'vitest';
import { createVirtualSensorSource } from '../src/testing.js';
import type {
  ClutchSample,
  FlipDirectionGestureType,
  FlipResult,
  MotionSample,
  OrientationSample,
} from '../src/types.js';

function collectSamples() {
  const motions: MotionSample[] = [];
  const orientations: OrientationSample[] = [];
  const clutches: ClutchSample[] = [];

  return {
    motions,
    orientations,
    clutches,
    handlers: {
      onMotion: (sample: MotionSample) => {
        motions.push(sample);
      },
      onOrientation: (sample: OrientationSample) => {
        orientations.push(sample);
      },
      onClutch: (sample: ClutchSample) => {
        clutches.push(sample);
      },
    },
  };
}

describe('createVirtualSensorSource', () => {
  it('returns default or custom requestPermission results', async () => {
    const defaultSource = createVirtualSensorSource();
    await expect(defaultSource.requestPermission?.()).resolves.toEqual({
      ok: true,
      value: 'granted',
    });

    const deniedResult: FlipResult<'granted'> = {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: 'User denied motion sensors.',
      },
    };
    const deniedSource = createVirtualSensorSource({ permissionResult: deniedResult });
    await expect(deniedSource.requestPermission?.()).resolves.toEqual(deniedResult);
  });

  it('fills sensible defaults for emitMotion, emitOrientation, and emitClutch and stops after stop()', () => {
    const source = createVirtualSensorSource();
    const { motions, orientations, clutches, handlers } = collectSamples();

    // Emitting before start is a no-op
    source.emitMotion({});
    expect(motions).toHaveLength(0);

    const startResult = source.start(handlers);
    expect(startResult).toEqual({ ok: true, value: undefined });

    source.emitMotion({});
    source.emitOrientation({});
    source.emitClutch({});

    expect(motions).toHaveLength(1);
    expect(motions[0]).toEqual({
      acceleration: null,
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 },
      intervalMs: 16,
      timestamp: 16,
    });

    expect(orientations).toHaveLength(1);
    expect(orientations[0]).toEqual({
      alpha: 0,
      beta: 90,
      gamma: 0,
      absolute: false,
      timestamp: 32,
    });

    expect(clutches).toHaveLength(1);
    expect(clutches[0]).toEqual({
      active: false,
      pointerId: 1,
      clientX: 300,
      clientY: 600,
      contactArea: 100,
      handedness: 'right',
      timestamp: 48,
    });

    // Explicit null values and overrides are preserved
    source.emitMotion({
      acceleration: { x: 1, y: 2, z: 3 },
      accelerationIncludingGravity: null,
      rotationRate: null,
      intervalMs: 20,
      timestamp: 100,
    });
    source.emitOrientation({ alpha: null, beta: null, gamma: null, absolute: true });
    source.emitClutch({ active: true, pointerId: null, handedness: 'left' });

    expect(motions[1]).toEqual({
      acceleration: { x: 1, y: 2, z: 3 },
      accelerationIncludingGravity: null,
      rotationRate: null,
      intervalMs: 20,
      timestamp: 100,
    });
    expect(orientations[1]).toEqual({
      alpha: null,
      beta: null,
      gamma: null,
      absolute: true,
      timestamp: 116,
    });
    expect(clutches[1]).toEqual({
      active: true,
      pointerId: null,
      clientX: 300,
      clientY: 600,
      contactArea: 100,
      handedness: 'left',
      timestamp: 132,
    });

    // stop() clears handlers
    source.stop();
    source.emitMotion({});
    source.emitOrientation({});
    source.emitClutch({});
    source.simulateGesture('flip-left');

    expect(motions).toHaveLength(2);
    expect(orientations).toHaveLength(2);
    expect(clutches).toHaveLength(2);
  });

  it('handles start() without optional onClutch handler', () => {
    const source = createVirtualSensorSource();
    const onMotion = vi.fn();
    const onOrientation = vi.fn();

    source.start({ onMotion, onOrientation });
    expect(() => source.emitClutch({ active: true })).not.toThrow();
    source.emitMotion({});
    expect(onMotion).toHaveBeenCalledTimes(1);
  });

  describe('simulateGesture for flip directions', () => {
    const cases: ReadonlyArray<{
      gesture: FlipDirectionGestureType;
      axis: 'alpha' | 'beta';
      sign: 1 | -1;
    }> = [
      { gesture: 'flip-left', axis: 'beta', sign: -1 },
      { gesture: 'flip-right', axis: 'beta', sign: 1 },
      { gesture: 'flip-up', axis: 'alpha', sign: -1 },
      { gesture: 'flip-down', axis: 'alpha', sign: 1 },
    ];

    it.each(cases)(
      'synthesizes W3C $gesture burst with correct sign, peak velocity, integrated angle, and neutral tail',
      ({ gesture, axis, sign }) => {
        const source = createVirtualSensorSource();
        const { motions, handlers } = collectSamples();
        source.start(handlers);

        const mag = 0.75;
        const expectedPeakVel = 120 + mag * 200; // 270 deg/s
        const expectedAngle = 15 + mag * 35; // 41.25 deg

        source.simulateGesture(gesture, { magnitude: mag });

        expect(motions.length).toBeGreaterThanOrEqual(12);

        // Last 5 frames must be neutral
        const neutralTail = motions.slice(-5);
        for (const frame of neutralTail) {
          expect(frame.rotationRate).toEqual({ alpha: 0, beta: 0, gamma: 0 });
          expect(frame.acceleration).toEqual({ x: 0, y: 0, z: 0 });
          expect(frame.accelerationIncludingGravity).toEqual({ x: 0, y: 9.8, z: 0 });
          expect(frame.intervalMs).toBe(16);
        }

        // Preceding 2 frames must be opposite-sign return stroke by default
        const returnFrames = motions.slice(-7, -5);
        for (const frame of returnFrames) {
          const rate = frame.rotationRate;
          expect(rate).not.toBeNull();
          const val = axis === 'beta' ? (rate?.beta ?? 0) : (rate?.alpha ?? 0);
          expect(Math.sign(val)).toBe(-sign);
        }

        const activeFrames = motions.slice(0, -7);
        const signedRates = activeFrames.map((frame) => {
          const rate = frame.rotationRate;
          expect(rate).not.toBeNull();
          if (!rate) {
            throw new Error('Expected non-null rotationRate');
          }
          expect(rate.gamma).toBe(0);
          if (axis === 'beta') {
            expect(rate.alpha).toBe(0);
            return rate.beta;
          }
          expect(rate.beta).toBe(0);
          return rate.alpha;
        });

        // Sign matches W3C convention and magnitude matches target peak
        for (const v of signedRates) {
          expect(Math.sign(v)).toBe(sign);
        }

        const absRates = signedRates.map((v) => Math.abs(v));
        const peak = Math.max(...absRates);
        expect(peak).toBeCloseTo(expectedPeakVel, 5);

        // Tail drops below 65% of peak before return/neutral frames
        const lastActiveRate = absRates.at(-1);
        expect(lastActiveRate).toBeDefined();
        expect(lastActiveRate ?? Number.POSITIVE_INFINITY).toBeLessThan(0.65 * peak);

        // Integrated angular excursion closely matches targetAngle
        const integratedAngle = activeFrames.reduce(
          (sum, frame, idx) => sum + (absRates[idx] ?? 0) * (frame.intervalMs / 1000),
          0,
        );
        expect(integratedAngle).toBeCloseTo(expectedAngle, 4);
      },
    );

    it('honors magnitude clamping, explicit overrides, and includeReturn: false', () => {
      const source = createVirtualSensorSource();
      const { motions, handlers } = collectSamples();
      source.start(handlers);

      source.simulateGesture('flip-right', {
        timestamp: 1000,
        peakVelocityDegPerSec: 250,
        angleDeg: 18,
      });

      const active = motions.slice(0, -7);
      const peak = Math.max(...active.map((m) => m.rotationRate?.beta ?? 0));
      const angle = active.reduce(
        (sum, m) => sum + (m.rotationRate?.beta ?? 0) * (m.intervalMs / 1000),
        0,
      );

      expect(motions[0]?.timestamp).toBe(1000);
      expect(peak).toBeCloseTo(250, 5);
      expect(angle).toBeCloseTo(18, 4);

      // includeReturn: false omits the 2 opposite-sign return frames
      motions.length = 0;
      source.simulateGesture('flip-right', {
        timestamp: 2000,
        peakVelocityDegPerSec: 250,
        angleDeg: 18,
        includeReturn: false,
      });
      const outboundOnly = motions.slice(0, -5);
      for (const m of outboundOnly) {
        expect(Math.sign(m.rotationRate?.beta ?? 0)).toBe(1);
      }

      // Clamps out-of-range magnitude (e.g. > 1 -> 1.0)
      motions.length = 0;
      source.simulateGesture('flip-left', { magnitude: 5, includeReturn: false });
      const clampedActive = motions.slice(0, -5);
      const clampedPeak = Math.max(
        ...clampedActive.map((m) => Math.abs(m.rotationRate?.beta ?? 0)),
      );
      const clampedAngle = clampedActive.reduce(
        (sum, m) => sum + Math.abs(m.rotationRate?.beta ?? 0) * (m.intervalMs / 1000),
        0,
      );
      expect(clampedPeak).toBeCloseTo(320, 5);
      expect(clampedAngle).toBeCloseTo(50, 4);
    });
  });

  describe('simulateGesture for back-tap and double-back-tap', () => {
    it('emits Z-axis impulse with zero rotationRate and 3 neutral frames for back-tap', () => {
      const source = createVirtualSensorSource();
      const { motions, handlers } = collectSamples();
      source.start(handlers);

      source.simulateGesture('back-tap', { magnitude: 0.5 });

      expect(motions).toHaveLength(4);
      expect(motions[0]).toEqual({
        acceleration: { x: 0, y: 0, z: 6.5 + 0.5 * 8.5 },
        accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        rotationRate: { alpha: 0, beta: 0, gamma: 0 },
        intervalMs: 16,
        timestamp: 16,
      });

      for (const neutral of motions.slice(1)) {
        expect(neutral.acceleration).toEqual({ x: 0, y: 0, z: 0 });
        expect(neutral.rotationRate).toEqual({ alpha: 0, beta: 0, gamma: 0 });
      }
    });

    it('emits two spaced Z-axis impulses for double-back-tap with custom overrides', () => {
      const source = createVirtualSensorSource();
      const { motions, handlers } = collectSamples();
      source.start(handlers);

      source.simulateGesture('double-back-tap', {
        timestamp: 500,
        peakImpulseMps2: 12.5,
        doubleTapDelayMs: 210,
      });

      const impulses = motions.filter((m) => (m.acceleration?.z ?? 0) > 0);
      expect(impulses).toHaveLength(2);
      expect(impulses[0]?.acceleration?.z).toBe(12.5);
      expect(impulses[1]?.acceleration?.z).toBe(12.5);
      expect(impulses[0]?.timestamp).toBe(500);
      expect(impulses[1]?.timestamp).toBe(710);

      for (const frame of motions) {
        expect(frame.rotationRate).toEqual({ alpha: 0, beta: 0, gamma: 0 });
      }
    });
  });

  it('maintains a monotonic clock and spaces back-to-back simulateGesture calls past cooldowns', () => {
    const source = createVirtualSensorSource();
    const { motions, handlers } = collectSamples();
    source.start(handlers);

    source.simulateGesture('flip-left');
    const firstBurstEnd = motions.at(-1)?.timestamp;
    const firstBurstCount = motions.length;

    source.simulateGesture('flip-right');
    const secondBurstStart = motions[firstBurstCount]?.timestamp;

    expect(firstBurstEnd).toBeDefined();
    expect(secondBurstStart).toBeDefined();
    if (firstBurstEnd === undefined || secondBurstStart === undefined) {
      throw new Error('Expected burst timestamps to be defined');
    }
    expect(secondBurstStart - firstBurstEnd).toBeGreaterThanOrEqual(400);

    // Strictly monotonic timestamps across all emitted samples
    for (let i = 1; i < motions.length; i++) {
      const current = motions[i];
      const previous = motions[i - 1];
      expect(current).toBeDefined();
      expect(previous).toBeDefined();
      if (current && previous) {
        expect(current.timestamp).toBeGreaterThan(previous.timestamp);
      }
    }
  });
});
