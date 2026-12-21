import { describe, expect, it } from 'vitest';
import { createGestureRecognizer } from '../src/gestures.js';
import type {
  BackTapGestureEvent,
  FlipDirectionGestureEvent,
  FlipGestureEvent,
  MotionSample,
  TiltGestureEvent,
} from '../src/types.js';

const DEG_TO_RAD = Math.PI / 180;

function makeMotion(overrides: Partial<MotionSample> = {}): MotionSample {
  return {
    acceleration: { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    intervalMs: 16,
    timestamp: 0,
    ...overrides,
  };
}

function discreteEvents(events: readonly FlipGestureEvent[]) {
  return events.filter(
    (e): e is FlipDirectionGestureEvent | BackTapGestureEvent => e.kind === 'discrete',
  );
}

function flipEvents(events: readonly FlipGestureEvent[]): FlipDirectionGestureEvent[] {
  return events.filter(
    (e): e is FlipDirectionGestureEvent => e.kind === 'discrete' && e.type.startsWith('flip-'),
  );
}

function tapEvents(events: readonly FlipGestureEvent[]): BackTapGestureEvent[] {
  return events.filter(
    (e): e is BackTapGestureEvent =>
      e.kind === 'discrete' && (e.type === 'back-tap' || e.type === 'double-back-tap'),
  );
}

function tiltEvents(events: readonly FlipGestureEvent[]): TiltGestureEvent[] {
  return events.filter((e): e is TiltGestureEvent => e.kind === 'continuous');
}

function feedFlipPulse(
  recognizer: ReturnType<typeof createGestureRecognizer>,
  opts: {
    axis: 'alpha' | 'beta';
    rates: readonly number[];
    startTs?: number;
    intervalMs?: number;
  },
): FlipDirectionGestureEvent[] {
  const startTs = opts.startTs ?? 0;
  const intervalMs = opts.intervalMs ?? 16;
  const emitted: FlipDirectionGestureEvent[] = [];

  for (let i = 0; i < opts.rates.length; i++) {
    const rate = opts.rates[i] ?? 0;
    const events = recognizer.pushMotion(
      makeMotion({
        intervalMs,
        timestamp: startTs + i * intervalMs,
        rotationRate: {
          alpha: opts.axis === 'alpha' ? rate : 0,
          beta: opts.axis === 'beta' ? rate : 0,
          gamma: 0,
        },
      }),
    );
    emitted.push(...flipEvents(events));
  }
  return emitted;
}

describe('createGestureRecognizer', () => {
  describe('peak-capture scalar wrist flips', () => {
    it('recognizes all 4 flip directions according to W3C axes conventions', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });

      const right = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [150, 220, 240, 190, 90],
        startTs: 0,
      });
      expect(right).toHaveLength(1);
      expect(right[0]?.type).toBe('flip-right');

      recognizer.reset();
      const left = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-150, -220, -240, -190, -90],
        startTs: 0,
      });
      expect(left).toHaveLength(1);
      expect(left[0]?.type).toBe('flip-left');

      recognizer.reset();
      const down = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [150, 220, 240, 190, 90],
        startTs: 0,
      });
      expect(down).toHaveLength(1);
      expect(down[0]?.type).toBe('flip-down');

      recognizer.reset();
      const up = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [-150, -220, -240, -190, -90],
        startTs: 0,
      });
      expect(up).toHaveLength(1);
      expect(up[0]?.type).toBe('flip-up');
    });

    it('differentiates small vs large flips monotonically with bounded [0, 1] magnitude', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });

      // Small flip just above floor (110 deg/s, ~13.7 deg)
      const small = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [120, 150, 160, 145, 140, 140, 80],
        startTs: 0,
      });
      expect(small).toHaveLength(1);
      const smallEvt = small[0];
      expect(smallEvt).toBeDefined();

      recognizer.reset();

      // Large forceful flip (near/above 320 deg/s and >= 50 deg)
      const large = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [200, 340, 420, 420, 390, 360, 340, 120],
        startTs: 0,
        intervalMs: 20,
      });
      expect(large).toHaveLength(1);
      const largeEvt = large[0];
      expect(largeEvt).toBeDefined();

      if (smallEvt && largeEvt) {
        expect(smallEvt.magnitude).toBeGreaterThanOrEqual(0);
        expect(smallEvt.magnitude).toBeLessThanOrEqual(1);
        expect(largeEvt.magnitude).toBeGreaterThanOrEqual(0);
        expect(largeEvt.magnitude).toBeLessThanOrEqual(1);
        expect(largeEvt.magnitude).toBeGreaterThan(smallEvt.magnitude);
        expect(largeEvt.peakVelocityDegPerSec).toBeGreaterThan(smallEvt.peakVelocityDegPerSec);
        expect(largeEvt.angleDeg).toBeGreaterThan(smallEvt.angleDeg);
        expect(largeEvt.durationMs).toBeGreaterThanOrEqual(smallEvt.durationMs);
      }
    });

    it('rejects micro-jitter below flipMinAngleDeg', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });
      // 120 deg/s for 1 frame (16ms) = 1.92 deg < 10 deg default
      const emitted = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [120, 20],
        startTs: 0,
      });
      expect(emitted).toHaveLength(0);
    });

    it('finalizes stroke when primary axis reverses sign or window elapses, and handles dt jumps', () => {
      const recognizer = createGestureRecognizer({ peakCaptureWindowMs: 90, requireReturn: false });

      // Constant velocity over > 90ms window triggers condition 3 (timestamp - start >= 90)
      const byWindow = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [180, 180, 180, 180, 180, 180, 180],
        startTs: 0,
        intervalMs: 16,
      });
      expect(byWindow).toHaveLength(1);
      expect(byWindow[0]?.durationMs).toBe(96);

      recognizer.reset();

      // Reversal after sufficient angle triggers condition 2
      const byReversal = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [250, 280, 280, -80],
        startTs: 0,
        intervalMs: 20,
      });
      expect(byReversal).toHaveLength(1);
      expect(byReversal[0]?.type).toBe('flip-down');

      recognizer.reset();

      // Single sample triggering capture, followed by a >90ms dt jump, finalizes cleanly
      const first = recognizer.pushMotion(
        makeMotion({
          intervalMs: 50,
          timestamp: 100,
          rotationRate: { alpha: 0, beta: 280, gamma: 0 }, // 14 deg
        }),
      );
      expect(flipEvents(first)).toHaveLength(0);

      const second = recognizer.pushMotion(
        makeMotion({
          intervalMs: 16,
          timestamp: 250, // gap > peakCaptureWindowMs (90)
          rotationRate: { alpha: 0, beta: 0, gamma: 0 },
        }),
      );
      const finalized = flipEvents(second);
      expect(finalized).toHaveLength(1);
      expect(finalized[0]?.type).toBe('flip-right');
      expect(finalized[0]?.angleDeg).toBeCloseTo(14, 1);
    });
  });

  describe('rebound-lock state machine', () => {
    it('suppresses opposite pulse during cooldown and slow return, allowing once neutral hold completes', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });

      // Fire flip-right ending around t=64
      const first = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [180, 240, 240, 200, 90],
        startTs: 0,
        intervalMs: 16,
      });
      expect(first).toHaveLength(1);
      const flipTs = first[0]?.timestamp ?? 64;

      // 1) Opposite pulse 90ms after flip -> suppressed by flipCooldownMs (320ms)
      const reboundDuringCooldown = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-180, -240, -240, -100],
        startTs: flipTs + 90,
        intervalMs: 16,
      });
      expect(reboundDuringCooldown).toHaveLength(0);

      // 2) After cooldown elapses (flipTs + 340), slow continuous return (>= 25 deg/s) keeps opposite locked
      for (let t = flipTs + 200; t <= flipTs + 360; t += 20) {
        const res = recognizer.pushMotion(
          makeMotion({
            intervalMs: 20,
            timestamp: t,
            rotationRate: { alpha: 0, beta: -40, gamma: 0 },
          }),
        );
        expect(flipEvents(res)).toHaveLength(0);
      }

      const oppositeWithoutNeutral = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-180, -240, -240, -90],
        startTs: flipTs + 380,
        intervalMs: 16,
      });
      expect(oppositeWithoutNeutral).toHaveLength(0);

      // 3) Rest < 25 deg/s for >= 60ms unlocks opposite gesture
      for (const t of [flipTs + 460, flipTs + 490, flipTs + 520, flipTs + 540]) {
        recognizer.pushMotion(
          makeMotion({
            intervalMs: 20,
            timestamp: t,
            rotationRate: { alpha: 0, beta: 5, gamma: 0 },
          }),
        );
      }

      const oppositeAfterNeutral = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-180, -240, -240, -200, -90],
        startTs: flipTs + 560,
        intervalMs: 16,
      });
      expect(oppositeAfterNeutral).toHaveLength(1);
      expect(oppositeAfterNeutral[0]?.type).toBe('flip-left');
    });

    it('unlocks opposite flip immediately after cooldown when neutral hold completed during cooldown', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });

      const first = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [200, 240, 240, 200, 90],
        startTs: 0,
        intervalMs: 16,
      });
      expect(first).toHaveLength(1);
      const flipTs = first[0]?.timestamp ?? 64;

      // Hold neutral for 80ms INSIDE the 320ms cooldown window
      for (const offset of [16, 32, 48, 64, 80]) {
        recognizer.pushMotion(
          makeMotion({
            intervalMs: 16,
            timestamp: flipTs + offset,
            rotationRate: { alpha: 0, beta: 0, gamma: 0 },
          }),
        );
      }

      // Immediately after cooldown (no extra post-cooldown neutral frames), flip-left should fire
      const opposite = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-200, -240, -240, -200, -90],
        startTs: flipTs + 330,
        intervalMs: 16,
      });
      expect(opposite).toHaveLength(1);
      expect(opposite[0]?.type).toBe('flip-left');
    });
  });

  describe('continuous tilt & gimbal-lock immunity', () => {
    it('handles upright portrait (beta ~ 89 deg) roll 20 deg right without gimbal lock or NaN', () => {
      const recognizer = createGestureRecognizer();

      // Baseline upright portrait: g = [0, 9.8, 0.17] (beta ~ 89 deg)
      const baseEvents = recognizer.pushMotion(
        makeMotion({
          timestamp: 0,
          intervalMs: 16,
          accelerationIncludingGravity: { x: 0, y: 9.8, z: 0.17 },
        }),
      );
      expect(tiltEvents(baseEvents)).toHaveLength(0);

      // Roll 20 deg right: g.x becomes negative (-9.8 * sin 20), g.y = 9.8 * cos 20
      const rollRad = 20 * DEG_TO_RAD;
      const rolledG = {
        x: -9.8 * Math.sin(rollRad),
        y: 9.8 * Math.cos(rollRad),
        z: 0.17,
      };

      let lastTilt: TiltGestureEvent | undefined;
      for (let i = 1; i <= 15; i++) {
        const evts = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              accelerationIncludingGravity: rolledG,
            }),
          ),
        );
        if (evts.length > 0) {
          lastTilt = evts[evts.length - 1];
        }
      }

      expect(lastTilt).toBeDefined();
      expect(Number.isNaN(lastTilt?.tiltX)).toBe(false);
      expect(Number.isNaN(lastTilt?.tiltY)).toBe(false);
      expect(lastTilt?.tiltX).toBeGreaterThan(0.5);
      expect(lastTilt?.tiltX).toBeLessThanOrEqual(1);
      expect(Math.abs(lastTilt?.tiltY ?? 1)).toBeLessThan(0.1);
      expect(lastTilt?.deltaRollDeg).toBeGreaterThan(18);
    });

    it('enforces deadzone, full-scale clamping, and emits return-to-neutral', () => {
      const recognizer = createGestureRecognizer();

      // Baseline flat screen up: (0, 0, 9.8)
      recognizer.pushMotion(
        makeMotion({
          timestamp: 0,
          intervalMs: 16,
          accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
        }),
      );

      // 4 deg tilt (< 6 deg deadzone) -> should not emit tilt events
      const smallRad = 4 * DEG_TO_RAD;
      for (let i = 1; i <= 10; i++) {
        const evts = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              accelerationIncludingGravity: {
                x: -9.8 * Math.sin(smallRad),
                y: 0,
                z: 9.8 * Math.cos(smallRad),
              },
            }),
          ),
        );
        expect(evts).toHaveLength(0);
      }

      // 40 deg tilt (> 28 deg tiltMaxAngleDeg) -> clamped to +1.0
      const largeRad = 40 * DEG_TO_RAD;
      let fullTilt: TiltGestureEvent | undefined;
      for (let i = 11; i <= 40; i++) {
        const evts = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              accelerationIncludingGravity: {
                x: -9.8 * Math.sin(largeRad),
                y: 0,
                z: 9.8 * Math.cos(largeRad),
              },
            }),
          ),
        );
        if (evts.length > 0) {
          fullTilt = evts[evts.length - 1];
        }
      }
      expect(fullTilt?.tiltX).toBe(1);

      // Return to neutral -> emits final event with tiltX === 0 and tiltY === 0, then stops emitting
      const neutralEmitted: TiltGestureEvent[] = [];
      for (let i = 41; i <= 120; i++) {
        const evts = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
            }),
          ),
        );
        neutralEmitted.push(...evts);
      }

      const zeroEvt = neutralEmitted.find((e) => e.tiltX === 0 && e.tiltY === 0);
      expect(zeroEvt).toBeDefined();

      // Subsequent neutral sample emits nothing
      const afterNeutral = tiltEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 121 * 16,
            intervalMs: 16,
            accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
          }),
        ),
      );
      expect(afterNeutral).toHaveLength(0);
    });

    it('re-zeroes baseline tilt on recalibrate() and setClutched(true)', () => {
      const recognizer = createGestureRecognizer();
      const tilt15Rad = 15 * DEG_TO_RAD;
      const tiltedG = {
        x: -9.8 * Math.sin(tilt15Rad),
        y: 0,
        z: 9.8 * Math.cos(tilt15Rad),
      };

      recognizer.pushMotion(
        makeMotion({
          timestamp: 0,
          intervalMs: 16,
          accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
        }),
      );

      for (let i = 1; i <= 15; i++) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: i * 16,
            intervalMs: 16,
            accelerationIncludingGravity: tiltedG,
          }),
        );
      }

      // Recalibrate at 15 deg posture -> becomes new zero baseline
      recognizer.recalibrate();
      const afterRecal = tiltEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 16 * 16,
            intervalMs: 16,
            accelerationIncludingGravity: tiltedG,
          }),
        ),
      );
      expect(afterRecal).toHaveLength(1);
      expect(afterRecal[0]?.tiltX).toBe(0);
      expect(afterRecal[0]?.deltaRollDeg).toBeCloseTo(0, 5);

      // Tilt another +15 deg (total 30 deg from flat, +15 from new baseline)
      const tilt30Rad = 30 * DEG_TO_RAD;
      const furtherTiltedG = {
        x: -9.8 * Math.sin(tilt30Rad),
        y: 0,
        z: 9.8 * Math.cos(tilt30Rad),
      };
      let lastEvt: TiltGestureEvent | undefined;
      for (let i = 17; i <= 35; i++) {
        const evts = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              accelerationIncludingGravity: furtherTiltedG,
            }),
          ),
        );
        if (evts.length > 0) {
          lastEvt = evts[evts.length - 1];
        }
      }
      expect(lastEvt?.tiltX).toBeGreaterThan(0.3);
      expect(lastEvt?.clutched).toBe(false);

      // setClutched(true) re-zeroes baseline and tags events with clutched: true
      recognizer.setClutched(true);
      const afterClutch = tiltEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 36 * 16,
            intervalMs: 16,
            accelerationIncludingGravity: furtherTiltedG,
          }),
        ),
      );
      expect(afterClutch).toHaveLength(1);
      expect(afterClutch[0]?.tiltX).toBe(0);
      expect(afterClutch[0]?.clutched).toBe(true);
    });
  });

  describe('back-tap and double-back-tap', () => {
    it('emits back-tap and double-back-tap, rejects rotational spikes, ignores <70ms bounce, and prevents triple-tap double-fire', () => {
      const recognizer = createGestureRecognizer();

      // Rotational spike (> 45 deg/s) with strong Z acceleration -> rejected
      const noisy = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 100,
            acceleration: { x: 0, y: 0, z: 9.0 },
            rotationRate: { alpha: 0, beta: 50, gamma: 0 },
          }),
        ),
      );
      expect(noisy).toHaveLength(0);

      // Tap 1 at t=200
      const tap1 = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 200,
            acceleration: { x: 0, y: 0, z: 8.5 },
            rotationRate: { alpha: 5, beta: 10, gamma: 5 },
          }),
        ),
      );
      expect(tap1).toHaveLength(1);
      expect(tap1[0]?.type).toBe('back-tap');
      expect(tap1[0]?.peakImpulseMps2).toBe(8.5);
      expect(tap1[0]?.magnitude).toBeGreaterThan(0);
      expect(tap1[0]?.magnitude).toBeLessThan(1);

      // Mechanical bounce at t=240 (40ms < 70ms refractory) -> ignored
      const bounce = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 240,
            acceleration: { x: 0, y: 0, z: 7.0 },
          }),
        ),
      );
      expect(bounce).toHaveLength(0);

      // Tap 2 at t=380 (180ms after Tap 1, within 380ms window) -> back-tap + double-back-tap
      const tap2 = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 380,
            acceleration: { x: 0, y: 0, z: -12.0 },
          }),
        ),
      );
      expect(tap2.map((e) => e.type)).toEqual(['back-tap', 'double-back-tap']);
      expect(tap2[1]?.peakImpulseMps2).toBe(12.0);

      // Tap 3 at t=520 (140ms after Tap 2) -> only back-tap, NOT another double-back-tap
      const tap3 = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 520,
            acceleration: { x: 0, y: 0, z: 8.0 },
          }),
        ),
      );
      expect(tap3.map((e) => e.type)).toEqual(['back-tap']);
    });

    it('falls back to high-pass filtered accelerationIncludingGravity.z when acceleration is null', () => {
      const recognizer = createGestureRecognizer();

      // Baseline samples at ~9.8 m/s^2
      for (let i = 0; i < 5; i++) {
        const res = tapEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 16,
              intervalMs: 16,
              acceleration: null,
              accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
            }),
          ),
        );
        expect(res).toHaveLength(0);
      }

      // Sharp tap spike of +7 m/s^2 on z -> 16.8 m/s^2
      const spiked = tapEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 80,
            intervalMs: 16,
            acceleration: null,
            accelerationIncludingGravity: { x: 0, y: 0, z: 16.8 },
          }),
        ),
      );
      expect(spiked).toHaveLength(1);
      expect(spiked[0]?.type).toBe('back-tap');
    });
  });

  describe('degraded gyro-less fallback, pushOrientation fallback, and reset()', () => {
    it('sets isDegradedGyro() === true when rotationRate is null and emits coarse flip from gravity delta', () => {
      const recognizer = createGestureRecognizer({ requireReturn: false });
      expect(recognizer.isDegradedGyro()).toBe(false);

      // Simulate a brisk right roll across 5 frames starting from flat (0, 0, 9.8)
      // At ~200 deg/s for 20ms per step -> 4 deg/step
      const emitted: FlipDirectionGestureEvent[] = [];
      const anglesDeg = [0, 4, 9, 15, 21, 23, 23];
      for (let i = 0; i < anglesDeg.length; i++) {
        const rad = (anglesDeg[i] ?? 0) * DEG_TO_RAD;
        const evts = recognizer.pushMotion(
          makeMotion({
            timestamp: i * 20,
            intervalMs: 20,
            rotationRate: null,
            acceleration: null,
            accelerationIncludingGravity: {
              x: -9.8 * Math.sin(rad),
              y: 0,
              z: 9.8 * Math.cos(rad),
            },
          }),
        );
        emitted.push(...flipEvents(evts));
      }

      expect(recognizer.isDegradedGyro()).toBe(true);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.type).toBe('flip-right');
      expect(emitted[0]?.angleDeg).toBeGreaterThanOrEqual(12);
    });

    it('uses pushOrientation as tilt fallback only until accelerationIncludingGravity is seen', () => {
      const recognizer = createGestureRecognizer();

      // Baseline orientation: flat
      const base = tiltEvents(
        recognizer.pushOrientation({
          alpha: 0,
          beta: 0,
          gamma: 0,
          absolute: false,
          timestamp: 0,
        }),
      );
      expect(base).toHaveLength(0);

      // Roll right 20 deg via orientation
      let lastOriTilt: TiltGestureEvent | undefined;
      for (let i = 1; i <= 15; i++) {
        const evts = tiltEvents(
          recognizer.pushOrientation({
            alpha: 0,
            beta: 0,
            gamma: 20,
            absolute: false,
            timestamp: i * 16,
          }),
        );
        if (evts.length > 0) {
          lastOriTilt = evts[evts.length - 1];
        }
      }
      expect(lastOriTilt?.tiltX).toBeGreaterThan(0.5);

      // Once motion with accelerationIncludingGravity arrives, pushOrientation is ignored
      recognizer.pushMotion(
        makeMotion({
          timestamp: 300,
          intervalMs: 16,
          accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
        }),
      );

      const ignored = recognizer.pushOrientation({
        alpha: 0,
        beta: 0,
        gamma: -30,
        absolute: false,
        timestamp: 320,
      });
      expect(ignored).toHaveLength(0);
    });

    it('clears all internal state on reset()', () => {
      const recognizer = createGestureRecognizer();

      // Put recognizer into degraded gyro, clutched, tilted, tap-pending, and cooldown states
      recognizer.setClutched(true);
      recognizer.pushMotion(
        makeMotion({
          timestamp: 0,
          intervalMs: 16,
          rotationRate: null,
          acceleration: { x: 0, y: 0, z: 8.0 },
          accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 },
        }),
      );
      expect(recognizer.isDegradedGyro()).toBe(true);

      recognizer.reset();
      expect(recognizer.isDegradedGyro()).toBe(false);

      // After reset: next tap does NOT double-fire from pre-reset tap; clutched is false
      const afterResetTap = discreteEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 50,
            intervalMs: 16,
            acceleration: { x: 0, y: 0, z: 8.0 },
            rotationRate: { alpha: 0, beta: 0, gamma: 0 },
          }),
        ),
      );
      expect(afterResetTap).toHaveLength(1);
      expect(afterResetTap[0]?.type).toBe('back-tap');
      expect(afterResetTap[0]?.clutched).toBe(false);

      // First orientation after reset captures new baseline instead of being blocked by prior motion
      const oriBase = recognizer.pushOrientation({
        alpha: 0,
        beta: 45,
        gamma: 0,
        absolute: false,
        timestamp: 100,
      });
      expect(oriBase).toHaveLength(0);
    });
  });

  describe('ongoing debounced auto-recalibration', () => {
    function rolledGravity(deg: number) {
      const rad = deg * DEG_TO_RAD;
      return { x: -9.8 * Math.sin(rad), y: 9.8 * Math.cos(rad), z: 0 };
    }

    it('rescues a held 25° posture shift after autoRecalibrateDelayMs, fires hook, and resets tilt to (0, 0)', () => {
      const recalTimes: number[] = [];
      const recognizer = createGestureRecognizer(
        { autoRecalibrateDelayMs: 1200 },
        { onAutoRecalibrate: (ts) => recalTimes.push(ts) },
      );

      // Baseline upright at t = 0
      recognizer.pushMotion(
        makeMotion({
          timestamp: 0,
          intervalMs: 16,
          accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        }),
      );

      // Shift to 25° right and hold steady with small handheld tremor (8 deg/s)
      const g25 = rolledGravity(25);
      const emittedTilts: TiltGestureEvent[] = [];
      let sawAutoAt: number | null = null;
      for (let t = 50; t <= 1400; t += 50) {
        const res = tiltEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: t,
              intervalMs: 50,
              accelerationIncludingGravity: g25,
              rotationRate: { alpha: 0, beta: 8, gamma: 0 },
            }),
          ),
        );
        emittedTilts.push(...res);
        if (recalTimes.length > 0 && sawAutoAt === null) {
          sawAutoAt = t;
        }
      }

      expect(recalTimes).toHaveLength(1);
      expect(sawAutoAt).toBe(1250);
      expect(emittedTilts[0]?.tiltX ?? 0).toBeGreaterThan(0);
      const last = emittedTilts.at(-1);
      expect(last?.tiltX).toBe(0);
      expect(last?.tiltY).toBe(0);

      // Subsequent samples at the new 25° posture remain neutral
      const followUp = tiltEvents(
        recognizer.pushMotion(
          makeMotion({
            timestamp: 1500,
            intervalMs: 50,
            accelerationIncludingGravity: g25,
          }),
        ),
      );
      expect(followUp).toHaveLength(0);
    });

    it('resets debounce timer when angular speed exceeds threshold or gravity leaves cone radius', () => {
      const recalTimes: number[] = [];
      const recognizer = createGestureRecognizer(
        {
          autoRecalibrateDelayMs: 600,
          autoRecalibrateVelocityDegPerSec: 18,
          autoRecalibrateRadiusDeg: 4,
        },
        { onAutoRecalibrate: (ts) => recalTimes.push(ts) },
      );

      recognizer.pushMotion(
        makeMotion({ timestamp: 0, accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } }),
      );

      // Hold 20° for 500ms (< 600ms), then disturb with velocity spike (25 deg/s)
      const g20 = rolledGravity(20);
      for (let t = 100; t <= 600; t += 100) {
        recognizer.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g20 }),
        );
      }
      recognizer.pushMotion(
        makeMotion({
          timestamp: 650,
          intervalMs: 50,
          accelerationIncludingGravity: g20,
          rotationRate: { alpha: 0, beta: 25, gamma: 0 },
        }),
      );
      expect(recalTimes).toHaveLength(0);

      // Hold 20° again for 400ms, then jump outside 4° cone to 26°
      for (let t = 700; t <= 1100; t += 100) {
        recognizer.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g20 }),
        );
      }
      const g26 = rolledGravity(26);
      for (let t = 1200; t <= 1700; t += 100) {
        recognizer.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g26 }),
        );
      }
      // Still hasn't reached 600ms since cone reset at t=1200 (elapsed 500ms)
      expect(recalTimes).toHaveLength(0);

      recognizer.pushMotion(
        makeMotion({ timestamp: 1800, intervalMs: 100, accelerationIncludingGravity: g26 }),
      );
      expect(recalTimes).toEqual([1800]);
    });

    it('does not emit spurious onAutoRecalibrate when already settled at neutral', () => {
      const recalTimes: number[] = [];
      const recognizer = createGestureRecognizer(
        { autoRecalibrateDelayMs: 300 },
        { onAutoRecalibrate: (ts) => recalTimes.push(ts) },
      );

      for (let t = 0; t <= 1500; t += 100) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: t,
            intervalMs: 100,
            accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
          }),
        );
      }

      expect(recalTimes).toHaveLength(0);
    });

    it('pauses auto-recalibration while clutched by default and allows it when opted in', () => {
      const pausedRecals: number[] = [];
      const defaultRec = createGestureRecognizer(
        { autoRecalibrateDelayMs: 400 },
        { onAutoRecalibrate: (ts) => pausedRecals.push(ts) },
      );
      defaultRec.pushMotion(
        makeMotion({ timestamp: 0, accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } }),
      );
      defaultRec.setClutched(true);
      const g25 = rolledGravity(25);
      for (let t = 100; t <= 1000; t += 100) {
        defaultRec.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g25 }),
        );
      }
      expect(pausedRecals).toHaveLength(0);

      const allowedRecals: number[] = [];
      const optedInRec = createGestureRecognizer(
        { autoRecalibrateDelayMs: 400, autoRecalibrateWhileClutched: true },
        { onAutoRecalibrate: (ts) => allowedRecals.push(ts) },
      );
      optedInRec.pushMotion(
        makeMotion({ timestamp: 0, accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } }),
      );
      optedInRec.setClutched(true);
      for (let t = 100; t <= 700; t += 100) {
        optedInRec.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g25 }),
        );
      }
      expect(allowedRecals).toEqual([500]);
    });

    it('disables auto-recalibration when autoRecalibrateDelayMs is 0', () => {
      const recalTimes: number[] = [];
      const recognizer = createGestureRecognizer(
        { autoRecalibrateDelayMs: 0 },
        { onAutoRecalibrate: (ts) => recalTimes.push(ts) },
      );
      recognizer.pushMotion(
        makeMotion({ timestamp: 0, accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } }),
      );
      const g25 = rolledGravity(25);
      for (let t = 100; t <= 2500; t += 100) {
        recognizer.pushMotion(
          makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g25 }),
        );
      }
      expect(recalTimes).toHaveLength(0);
    });

    it('silently creeps baseline toward small drift inside the deadzone without emitting tilt', () => {
      const recalTimes: number[] = [];
      const recognizer = createGestureRecognizer(
        {
          tiltDeadzoneDeg: 6,
          autoRecalibrateDelayMs: 5000, // disable Tier 1 stillness snap so we isolate Tier 2 creep
        },
        { onAutoRecalibrate: (ts) => recalTimes.push(ts) },
      );
      recognizer.pushMotion(
        makeMotion({ timestamp: 0, accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 } }),
      );

      // Drift 4° right (inside 6° deadzone) over 4 seconds
      const g4 = rolledGravity(4);
      const emitted: TiltGestureEvent[] = [];
      for (let t = 100; t <= 4000; t += 100) {
        emitted.push(
          ...tiltEvents(
            recognizer.pushMotion(
              makeMotion({ timestamp: t, intervalMs: 100, accelerationIncludingGravity: g4 }),
            ),
          ),
        );
      }
      expect(emitted).toHaveLength(0);
      expect(recalTimes).toHaveLength(0);

      // Now tilt to 8° total (only ~4° above creeped baseline, < 6° deadzone) -> should stay 0!
      const g8 = rolledGravity(8);
      const afterDrift = tiltEvents(
        recognizer.pushMotion(
          makeMotion({ timestamp: 4100, intervalMs: 100, accelerationIncludingGravity: g8 }),
        ),
      );
      expect(afterDrift).toHaveLength(0);
    });
  });

  describe('default requireReturn', () => {
    it('requires a return stroke by default and suppresses one-way outbound flicks', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 60,
        flipMinAngleDeg: 3,
        returnWindowMs: 300,
      });

      const outbound = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [120, 180, 180, 80, 0, 0, 0],
        startTs: 0,
        intervalMs: 20,
      });
      expect(outbound).toHaveLength(0);

      // Idle past returnWindowMs -> still nothing emitted
      const idle = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [0, 0, 0, 0],
        startTs: 200,
        intervalMs: 100,
      });
      expect(idle).toHaveLength(0);
    });

    it('emits flip by default when followed by a return stroke within returnWindowMs', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 60,
        flipMinAngleDeg: 3,
        returnWindowMs: 300,
      });

      // Outbound right (+beta) followed by pause and return left (-beta)
      const outbound = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [120, 180, 180, 60, 0],
        startTs: 0,
        intervalMs: 20,
      });
      expect(outbound).toHaveLength(0);

      const confirmed = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [-80, -140, -120, 0],
        startTs: 160,
        intervalMs: 20,
      });
      expect(confirmed).toHaveLength(1);
      expect(confirmed[0]?.type).toBe('flip-right');
      expect(confirmed[0]?.durationMs).toBeGreaterThanOrEqual(160);
    });

    it('allows opting out via requireReturn: false', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 60,
        flipMinAngleDeg: 3,
        requireReturn: false,
      });

      const outbound = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [120, 180, 180, 80, 0],
        startTs: 0,
        intervalMs: 20,
      });
      expect(outbound).toHaveLength(1);
      expect(outbound[0]?.type).toBe('flip-right');
    });

    it('confirms immediately on a crisp sign reversal frame and ignores expired returns', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 3,
        returnWindowMs: 200,
      });

      const crisp = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [140, 200, 180, -120],
        startTs: 0,
        intervalMs: 20,
      });
      expect(crisp).toHaveLength(1);
      expect(crisp[0]?.type).toBe('flip-down');

      recognizer.reset();

      // Outbound flick at t=0..60ms, return arrives at t=400ms (> 200ms window)
      const out = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [-140, -200, -160, -40],
        startTs: 0,
        intervalMs: 20,
      });
      expect(out).toHaveLength(0);

      const lateReturn = feedFlipPulse(recognizer, {
        axis: 'alpha',
        rates: [50, 0],
        startTs: 400,
        intervalMs: 20,
      });
      expect(lateReturn).toHaveLength(0);
    });
  });

  describe('axis disambiguation', () => {
    it('classifies flip by full-stroke integrated angle rather than the first frame crossing threshold', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 10,
        axisDominanceRatio: 1.3,
        requireReturn: false,
      });

      // Frame 1: beta (roll) barely crosses 80 deg/s first (90 vs 70).
      // Subsequent frames: alpha (pitch down) strongly dominates the stroke!
      const frames: Array<{ alpha: number; beta: number }> = [
        { alpha: 70, beta: 90 },
        { alpha: 200, beta: 40 },
        { alpha: 240, beta: 30 },
        { alpha: 220, beta: 20 },
        { alpha: 180, beta: 10 },
        { alpha: 80, beta: 0 },
      ];
      const emitted = frames.flatMap((r, i) =>
        flipEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: i * 20,
              intervalMs: 20,
              rotationRate: { alpha: r.alpha, beta: r.beta, gamma: 0 },
            }),
          ),
        ),
      );
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.type).toBe('flip-down');
      expect(emitted[0]?.peakVelocityDegPerSec).toBe(240);
      expect(emitted[0]?.angleDeg).toBeCloseTo(19.8, 2);
    });

    it('rejects ambiguous diagonal flicks when dominant/secondary ratio is below axisDominanceRatio and allows them when disabled', () => {
      const diagonalFrames: Array<{ alpha: number; beta: number }> = [
        { alpha: 150, beta: 170 },
        { alpha: 180, beta: 200 },
        { alpha: 170, beta: 190 },
        { alpha: 60, beta: 70 },
      ];
      // Ratio = 630 / 560 = 1.125 < 1.3 default
      const gated = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 10,
        axisDominanceRatio: 1.3,
        requireReturn: false,
      });
      const rejected = diagonalFrames.flatMap((r, i) =>
        flipEvents(
          gated.pushMotion(
            makeMotion({
              timestamp: i * 20,
              intervalMs: 20,
              rotationRate: { alpha: r.alpha, beta: r.beta, gamma: 0 },
            }),
          ),
        ),
      );
      expect(rejected).toHaveLength(0);

      // With axisDominanceRatio: 1 (disabled), the stronger roll axis wins
      const ungated = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 10,
        axisDominanceRatio: 1,
        requireReturn: false,
      });
      const accepted = diagonalFrames.flatMap((r, i) =>
        flipEvents(
          ungated.pushMotion(
            makeMotion({
              timestamp: i * 20,
              intervalMs: 20,
              rotationRate: { alpha: r.alpha, beta: r.beta, gamma: 0 },
            }),
          ),
        ),
      );
      expect(accepted).toHaveLength(1);
      expect(accepted[0]?.type).toBe('flip-right');
    });

    it('does not let a frame-1 blip toward the locked opposite axis block a genuine orthogonal flip', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 10,
        flipCooldownMs: 120,
        axisDominanceRatio: 1.3,
        requireReturn: false,
      });

      // First flip: flip-right (locks opposite: flip-left until neutral hold)
      const first = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [140, 220, 200, 80],
        startTs: 0,
        intervalMs: 20,
      });
      expect(first).toHaveLength(1);
      expect(first[0]?.type).toBe('flip-right');

      // After cooldown (without neutral hold), an orthogonal flip-up starts with a tiny -beta blip
      const orthoFrames: Array<{ alpha: number; beta: number }> = [
        { alpha: -70, beta: -85 },
        { alpha: -210, beta: -20 },
        { alpha: -230, beta: -10 },
        { alpha: -200, beta: 0 },
        { alpha: -60, beta: 0 },
      ];
      const second = orthoFrames.flatMap((r, i) =>
        flipEvents(
          recognizer.pushMotion(
            makeMotion({
              timestamp: 300 + i * 20,
              intervalMs: 20,
              rotationRate: { alpha: r.alpha, beta: r.beta, gamma: 0 },
            }),
          ),
        ),
      );
      expect(second).toHaveLength(1);
      expect(second[0]?.type).toBe('flip-up');
    });
  });

  describe('adaptiveNoiseFloor', () => {
    it('is disabled by default and keeps base floors unchanged under noise', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMinAngleDeg: 10,
      });
      for (let t = 0; t <= 2000; t += 50) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: t,
            intervalMs: 50,
            rotationRate: { alpha: 0, beta: 50 * Math.sin(t / 100), gamma: 0 },
          }),
        );
      }
      expect(recognizer.getAmbientNoiseState?.()).toEqual({
        enabled: false,
        noiseDegPerSec: 0,
        effectiveFlipVelocityDegPerSec: 80,
        effectiveFlipMinAngleDeg: 10,
      });
    });

    it('lifts effective floor under sustained tremor, blocks marginal flips, passes strong flips, clamps boost, and decays when calm', () => {
      const recognizer = createGestureRecognizer({
        flipVelocityDegPerSec: 80,
        flipMaxVelocityDegPerSec: 320,
        flipMinAngleDeg: 10,
        flipMaxAngleDeg: 50,
        adaptiveNoiseFloor: true,
        adaptiveNoiseMargin: 2.2,
        adaptiveNoiseMaxVelocityBoostDegPerSec: 50,
        requireReturn: false,
      });

      // Calm baseline stays at configured floor
      for (let t = 0; t <= 1000; t += 50) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: t,
            intervalMs: 50,
            rotationRate: { alpha: 0, beta: 4, gamma: 0 },
          }),
        );
      }
      expect(recognizer.getAmbientNoiseState?.().effectiveFlipVelocityDegPerSec).toBe(80);
      expect(recognizer.getAmbientNoiseState?.().effectiveFlipMinAngleDeg).toBe(10);

      // Sustained ~50 deg/s walking tremor lifts floors, clamped at base + 50 = 130 deg/s
      for (let t = 1050; t <= 6000; t += 50) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: t,
            intervalMs: 50,
            rotationRate: { alpha: 0, beta: 50 * (t % 100 === 0 ? 1 : -1), gamma: 0 },
          }),
        );
      }
      const noisyState = recognizer.getAmbientNoiseState?.();
      expect(noisyState?.enabled).toBe(true);
      expect(noisyState?.noiseDegPerSec).toBeGreaterThan(35);
      expect(noisyState?.effectiveFlipVelocityDegPerSec).toBeGreaterThan(80);
      expect(noisyState?.effectiveFlipVelocityDegPerSec).toBeLessThanOrEqual(130);
      expect(noisyState?.effectiveFlipMinAngleDeg).toBeGreaterThan(10);

      // Marginal 85 deg/s flick is suppressed under noisy floor
      const weak = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [85, 85, 85, 85, 85, 85, 85, 85],
        startTs: 6100,
        intervalMs: 20,
      });
      expect(weak).toHaveLength(0);

      // Strong 180 deg/s deliberate flick still registers
      const strong = feedFlipPulse(recognizer, {
        axis: 'beta',
        rates: [160, 190, 180, 170, 160, 90],
        startTs: 6500,
        intervalMs: 20,
      });
      expect(strong).toHaveLength(1);
      expect(strong[0]?.type).toBe('flip-right');

      // Sustained calm decays noise floor back down toward base
      for (let t = 7000; t <= 16000; t += 50) {
        recognizer.pushMotion(
          makeMotion({
            timestamp: t,
            intervalMs: 50,
            rotationRate: { alpha: 0, beta: 0, gamma: 0 },
          }),
        );
      }
      const calmAgain = recognizer.getAmbientNoiseState?.();
      expect(calmAgain?.effectiveFlipVelocityDegPerSec).toBe(80);
      expect(calmAgain?.effectiveFlipMinAngleDeg).toBe(10);
    });
  });
});
