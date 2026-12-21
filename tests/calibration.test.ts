import { describe, expect, it } from 'vitest';
import { computeCalibrationResult, createCalibrationSession } from '../src/calibration.js';
import type { CalibrationSample, FlipDirectionGestureEvent, MotionSample } from '../src/types.js';

function emitFlipBurst(
  push: (sample: MotionSample) => unknown,
  clock: { ts: number },
  betaVel: number,
  frames = 9,
  includeReturn = true,
): void {
  const dt = 16;
  clock.ts += 450;
  for (let i = 0; i < frames; i++) {
    clock.ts += dt;
    push({
      acceleration: { x: 0, y: 0, z: 0 },
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      rotationRate: { alpha: 0, beta: betaVel, gamma: 0 },
      intervalMs: dt,
      timestamp: clock.ts,
    });
  }
  clock.ts += dt;
  push({
    acceleration: { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    intervalMs: dt,
    timestamp: clock.ts,
  });
  if (includeReturn) {
    for (let i = 0; i < 3; i++) {
      clock.ts += dt;
      push({
        acceleration: { x: 0, y: 0, z: 0 },
        accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
        rotationRate: {
          alpha: 0,
          beta: -Math.max(40, Math.abs(betaVel) * 0.5) * Math.sign(betaVel),
          gamma: 0,
        },
        intervalMs: dt,
        timestamp: clock.ts,
      });
    }
  }
  for (let i = 0; i < 5; i++) {
    clock.ts += dt;
    push({
      acceleration: { x: 0, y: 0, z: 0 },
      accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 },
      intervalMs: dt,
      timestamp: clock.ts,
    });
  }
}

describe('guided calibration', () => {
  it('advances light (0..3) -> deep (0..2) -> complete via pushMotion including soft flips', () => {
    const session = createCalibrationSession({
      lightSampleCount: 3,
      deepSampleCount: 2,
      requireReturn: true,
    });
    const clock = { ts: 1000 };

    expect(session.getProgress().phase).toBe('light');

    // Soft flicks below default 80 deg/s floor should still be captured cleanly
    emitFlipBurst((s) => session.pushMotion(s), clock, 55, 8);
    expect(session.getProgress().lightCount).toBe(1);
    expect(session.getProgress().phase).toBe('light');

    emitFlipBurst((s) => session.pushMotion(s), clock, -60, 8);
    expect(session.getProgress().lightCount).toBe(2);
    expect(session.getProgress().phase).toBe('light');

    emitFlipBurst((s) => session.pushMotion(s), clock, 62, 8);
    expect(session.getProgress().lightCount).toBe(3);
    expect(session.getProgress().phase).toBe('deep');
    expect(session.getProgress().result).toBeNull();

    emitFlipBurst((s) => session.pushMotion(s), clock, 260, 10);
    expect(session.getProgress().deepCount).toBe(1);
    expect(session.getProgress().phase).toBe('deep');

    emitFlipBurst((s) => session.pushMotion(s), clock, -280, 10);
    const done = session.getProgress();
    expect(done.phase).toBe('complete');
    expect(done.deepCount).toBe(2);
    expect(done.result).not.toBeNull();
    expect(done.result?.separationQuality).toBe('good');
    expect(done.result?.thresholds.flipVelocityDegPerSec).toBeGreaterThanOrEqual(40);
    expect(done.result?.thresholds.flipMaxVelocityDegPerSec).toBeGreaterThan(
      done.result?.thresholds.flipVelocityDegPerSec ?? 0,
    );

    // Extra pushes after complete are ignored
    emitFlipBurst((s) => session.pushMotion(s), clock, 300, 10);
    expect(session.getProgress().deepCount).toBe(2);

    // reset() clears all state
    const cleared = session.reset();
    expect(cleared.phase).toBe('light');
    expect(cleared.lightCount).toBe(0);
    expect(cleared.deepCount).toBe(0);
    expect(cleared.result).toBeNull();
  });

  it('supports direct pushGesture capture and flags narrow separation', () => {
    const session = createCalibrationSession({ lightSampleCount: 2, deepSampleCount: 1 });
    const makeGesture = (
      type: FlipDirectionGestureEvent['type'],
      peakVelocityDegPerSec: number,
      angleDeg: number,
      timestamp: number,
    ): FlipDirectionGestureEvent => ({
      kind: 'discrete',
      type,
      magnitude: 0.5,
      peakVelocityDegPerSec,
      angleDeg,
      durationMs: 150,
      clutched: false,
      timestamp,
    });

    session.pushGesture(makeGesture('flip-right', 180, 28, 100));
    session.pushGesture(makeGesture('flip-left', 190, 30, 500));
    const done = session.pushGesture(makeGesture('flip-right', 200, 32, 900));

    expect(done.phase).toBe('complete');
    expect(done.result?.separationQuality).toBe('narrow');
    expect(done.result?.drawerMagnitudeThreshold).toBeGreaterThanOrEqual(0.65);
    expect(done.result?.drawerMagnitudeThreshold).toBeLessThanOrEqual(0.94);
  });

  it('clamps extreme sample values to safe min/max threshold bounds', () => {
    const extremeLow: CalibrationSample[] = [
      {
        phase: 'light',
        type: 'flip-right',
        peakVelocityDegPerSec: 12,
        angleDeg: 1,
        durationMs: 80,
        timestamp: 100,
      },
    ];
    const extremeHigh: CalibrationSample[] = [
      {
        phase: 'deep',
        type: 'flip-right',
        peakVelocityDegPerSec: 1200,
        angleDeg: 180,
        durationMs: 160,
        timestamp: 600,
      },
    ];
    const res = computeCalibrationResult(extremeLow, extremeHigh);
    expect(res.thresholds.flipVelocityDegPerSec).toBe(40);
    expect(res.thresholds.flipMinAngleDeg).toBe(5);
    expect(res.thresholds.flipMaxVelocityDegPerSec).toBe(520);
    expect(res.thresholds.flipMaxAngleDeg).toBe(80);
    expect(res.drawerMagnitudeThreshold).toBeGreaterThanOrEqual(0.65);
    expect(res.drawerMagnitudeThreshold).toBeLessThanOrEqual(0.94);
  });
});
