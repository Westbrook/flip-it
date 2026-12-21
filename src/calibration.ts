import { createGestureRecognizer } from './gestures.js';
import type {
  CalibrationOptions,
  CalibrationPhase,
  CalibrationProgress,
  CalibrationResult,
  CalibrationSample,
  CalibrationSession,
  FlipDirectionGestureEvent,
  MotionSample,
} from './types.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const lo = sorted[mid - 1] ?? 0;
  const hi = sorted[mid] ?? lo;
  return (lo + hi) / 2;
}

function isDirectionalFlip(event: {
  readonly kind: string;
  readonly type: string;
}): event is FlipDirectionGestureEvent {
  return (
    event.kind === 'discrete' &&
    (event.type === 'flip-left' ||
      event.type === 'flip-right' ||
      event.type === 'flip-up' ||
      event.type === 'flip-down')
  );
}

/**
 * Derives clamped flip velocity/angle thresholds and a drawer magnitude boundary
 * from captured light navigation flips and deliberate deep flips.
 */
export function computeCalibrationResult(
  lightSamples: readonly CalibrationSample[],
  deepSamples: readonly CalibrationSample[],
): CalibrationResult {
  const lightVels = lightSamples.map((s) => s.peakVelocityDegPerSec);
  const lightAngles = lightSamples.map((s) => s.angleDeg);
  const deepVels = deepSamples.map((s) => s.peakVelocityDegPerSec);
  const deepAngles = deepSamples.map((s) => s.angleDeg);

  const lightVelMin = lightVels.length > 0 ? Math.min(...lightVels) : 80;
  const lightVelMed = lightVels.length > 0 ? median(lightVels) : 80;
  const lightAngleMin = lightAngles.length > 0 ? Math.min(...lightAngles) : 10;
  const lightAngleMed = lightAngles.length > 0 ? median(lightAngles) : 10;

  const deepVelMed = deepVels.length > 0 ? median(deepVels) : 320;
  const deepAngleMed = deepAngles.length > 0 ? median(deepAngles) : 50;

  const flipVelocityDegPerSec = Math.round(
    clamp(Math.min(lightVelMin * 0.8, lightVelMed * 0.65), 40, 160),
  );
  const flipMinAngleDeg = Math.round(
    clamp(Math.min(lightAngleMin * 0.8, lightAngleMed * 0.65), 5, 22),
  );
  const flipMaxVelocityDegPerSec = Math.round(
    clamp(Math.max(deepVelMed * 1.1, flipVelocityDegPerSec + 120), 180, 520),
  );
  const flipMaxAngleDeg = Math.round(
    clamp(Math.max(deepAngleMed * 1.1, flipMinAngleDeg + 20), 28, 80),
  );

  const velSpan = Math.max(1, flipMaxVelocityDegPerSec - flipVelocityDegPerSec);
  const angleSpan = Math.max(1, flipMaxAngleDeg - flipMinAngleDeg);
  const score = (sample: CalibrationSample): number => {
    const normVel = clamp((sample.peakVelocityDegPerSec - flipVelocityDegPerSec) / velSpan, 0, 1);
    const normAngle = clamp((sample.angleDeg - flipMinAngleDeg) / angleSpan, 0, 1);
    return clamp(0.5 * normVel + 0.5 * normAngle, 0, 1);
  };

  const lightMaxMag = lightSamples.length > 0 ? Math.max(...lightSamples.map(score)) : 0.35;
  const deepMinMag = deepSamples.length > 0 ? Math.min(...deepSamples.map(score)) : 0.85;
  const separation = deepMinMag - lightMaxMag;

  const drawerMagnitudeThreshold = Number(
    clamp(
      separation > 0.06 ? lightMaxMag + separation * 0.65 : Math.max(0.75, lightMaxMag + 0.14),
      0.65,
      0.94,
    ).toFixed(2),
  );
  const separationQuality: 'good' | 'narrow' = separation >= 0.12 ? 'good' : 'narrow';

  return {
    thresholds: {
      flipVelocityDegPerSec,
      flipMaxVelocityDegPerSec,
      flipMinAngleDeg,
      flipMaxAngleDeg,
    },
    drawerMagnitudeThreshold,
    separationQuality,
    lightSamples: [...lightSamples],
    deepSamples: [...deepSamples],
  };
}

/**
 * Creates a guided calibration session that captures light navigation flips followed
 * by deliberate deep flips and computes personalized thresholds.
 */
export function createCalibrationSession(options?: CalibrationOptions): CalibrationSession {
  const lightTarget = Math.max(1, Math.round(options?.lightSampleCount ?? 3));
  const deepTarget = Math.max(1, Math.round(options?.deepSampleCount ?? 2));
  const requireReturn = options?.requireReturn ?? true;

  const recognizer = createGestureRecognizer({
    flipVelocityDegPerSec: 35,
    flipMaxVelocityDegPerSec: 450,
    flipMinAngleDeg: 4,
    flipMaxAngleDeg: 75,
    flipCooldownMs: 280,
    requireReturn,
    axisDominanceRatio: 1.15,
    autoRecalibrateDelayMs: 0,
  });

  let lightSamples: CalibrationSample[] = [];
  let deepSamples: CalibrationSample[] = [];
  let phase: CalibrationPhase = 'light';
  let result: CalibrationResult | null = null;

  function buildProgress(): CalibrationProgress {
    return {
      phase,
      lightCount: lightSamples.length,
      lightTarget,
      deepCount: deepSamples.length,
      deepTarget,
      lightSamples: [...lightSamples],
      deepSamples: [...deepSamples],
      result,
    };
  }

  function recordGesture(event: FlipDirectionGestureEvent): void {
    if (phase === 'complete') {
      return;
    }
    const sample: CalibrationSample = {
      phase,
      type: event.type,
      peakVelocityDegPerSec: event.peakVelocityDegPerSec,
      angleDeg: event.angleDeg,
      durationMs: event.durationMs,
      timestamp: event.timestamp,
    };
    if (phase === 'light') {
      lightSamples.push(sample);
      if (lightSamples.length >= lightTarget) {
        phase = 'deep';
      }
    } else {
      deepSamples.push(sample);
      if (deepSamples.length >= deepTarget) {
        result = computeCalibrationResult(lightSamples, deepSamples);
        phase = 'complete';
      }
    }
  }

  return {
    pushMotion(sample: MotionSample): CalibrationProgress {
      if (phase === 'complete') {
        return buildProgress();
      }
      const events = recognizer.pushMotion(sample);
      for (const event of events) {
        if (isDirectionalFlip(event)) {
          recordGesture(event);
        }
      }
      return buildProgress();
    },

    pushGesture(event: FlipDirectionGestureEvent): CalibrationProgress {
      recordGesture(event);
      return buildProgress();
    },

    getProgress(): CalibrationProgress {
      return buildProgress();
    },

    reset(): CalibrationProgress {
      recognizer.reset();
      lightSamples = [];
      deepSamples = [];
      phase = 'light';
      result = null;
      return buildProgress();
    },
  };
}
