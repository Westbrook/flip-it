import type {
  ClutchSample,
  DiscreteGestureType,
  FlipDirectionGestureType,
  FlipResult,
  MotionSample,
  OrientationSample,
  RotationRate,
  SensorSourceHandlers,
  SimulateGestureOptions,
  Vector3,
  VirtualSensorSource,
} from './types.js';

const FRAME_INTERVAL_MS = 16;
const NEUTRAL_ACCEL: Vector3 = { x: 0, y: 0, z: 0 };
const UPRIGHT_GRAVITY: Vector3 = { x: 0, y: 9.8, z: 0 };
const NEUTRAL_ROTATION: RotationRate = { alpha: 0, beta: 0, gamma: 0 };
const COOLDOWN_GAP_MS = 420;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildFlipWeights(targetSum: number): readonly number[] {
  // Opening frame is 1.0 (peak) so it always crosses flipVelocityDegPerSec for mag >= 0.
  // Plateau frames stay in [0.65, 1.0] so stroke capture runs until the 0.5x decay tail.
  // Total active span stays <= 160ms (peakCaptureWindowMs).
  if (targetSum <= 1.5) {
    return [1, Math.max(0.25, Math.min(0.5, targetSum - 1))];
  }
  const tail = 0.5;
  const remaining = targetSum - (1 + tail);
  if (remaining <= 0.05) {
    return [1, tail];
  }
  const count = Math.min(9, Math.max(1, Math.ceil(remaining)));
  const perFrame = Math.min(1, remaining / count);
  const weights: number[] = [1];
  for (let i = 0; i < count; i++) {
    weights.push(perFrame);
  }
  weights.push(tail);
  return weights;
}

function rotationForDirection(
  gesture: FlipDirectionGestureType,
  signedVelocity: number,
): RotationRate {
  switch (gesture) {
    case 'flip-left':
      return { alpha: 0, beta: -signedVelocity, gamma: 0 };
    case 'flip-right':
      return { alpha: 0, beta: signedVelocity, gamma: 0 };
    case 'flip-up':
      return { alpha: -signedVelocity, beta: 0, gamma: 0 };
    case 'flip-down':
      return { alpha: signedVelocity, beta: 0, gamma: 0 };
  }
}

export function createVirtualSensorSource(options?: {
  readonly permissionResult?: FlipResult<'granted'>;
}): VirtualSensorSource {
  let activeHandlers: SensorSourceHandlers | null = null;
  let lastTimestamp = 0;
  let lastGestureEndTimestamp: number | null = null;

  function resolveTimestamp(explicit?: number): number {
    if (explicit !== undefined) {
      if (explicit > lastTimestamp) {
        lastTimestamp = explicit;
      }
      return explicit;
    }
    lastTimestamp += FRAME_INTERVAL_MS;
    return lastTimestamp;
  }

  function emitMotionFrame(handlers: SensorSourceHandlers, sample: Partial<MotionSample>): void {
    const timestamp = resolveTimestamp(sample.timestamp);
    handlers.onMotion({
      acceleration: sample.acceleration !== undefined ? sample.acceleration : null,
      accelerationIncludingGravity:
        sample.accelerationIncludingGravity !== undefined
          ? sample.accelerationIncludingGravity
          : { ...UPRIGHT_GRAVITY },
      rotationRate:
        sample.rotationRate !== undefined ? sample.rotationRate : { ...NEUTRAL_ROTATION },
      intervalMs: sample.intervalMs ?? FRAME_INTERVAL_MS,
      timestamp,
    });
  }

  function emitBackTapBurst(
    handlers: SensorSourceHandlers,
    startTs: number,
    peakZ: number,
    maxEndTs?: number,
  ): number {
    emitMotionFrame(handlers, {
      acceleration: { x: 0, y: 0, z: peakZ },
      accelerationIncludingGravity: { ...UPRIGHT_GRAVITY },
      rotationRate: { ...NEUTRAL_ROTATION },
      intervalMs: FRAME_INTERVAL_MS,
      timestamp: startTs,
    });

    let endTs = startTs;
    for (let i = 1; i <= 3; i++) {
      const neutralTs = startTs + i * FRAME_INTERVAL_MS;
      if (maxEndTs !== undefined && neutralTs >= maxEndTs) {
        break;
      }
      endTs = neutralTs;
      emitMotionFrame(handlers, {
        acceleration: { ...NEUTRAL_ACCEL },
        accelerationIncludingGravity: { ...UPRIGHT_GRAVITY },
        rotationRate: { ...NEUTRAL_ROTATION },
        intervalMs: FRAME_INTERVAL_MS,
        timestamp: neutralTs,
      });
    }
    return endTs;
  }

  return {
    async requestPermission(): Promise<FlipResult<'granted'>> {
      return options?.permissionResult ?? { ok: true, value: 'granted' };
    },

    start(handlers: SensorSourceHandlers): FlipResult<void> {
      activeHandlers = handlers;
      return { ok: true, value: undefined };
    },

    stop(): void {
      activeHandlers = null;
    },

    emitMotion(sample: Partial<MotionSample>): void {
      if (!activeHandlers) {
        return;
      }
      emitMotionFrame(activeHandlers, sample);
    },

    emitOrientation(sample: Partial<OrientationSample>): void {
      if (!activeHandlers) {
        return;
      }
      const timestamp = resolveTimestamp(sample.timestamp);
      activeHandlers.onOrientation({
        alpha: sample.alpha !== undefined ? sample.alpha : 0,
        beta: sample.beta !== undefined ? sample.beta : 90,
        gamma: sample.gamma !== undefined ? sample.gamma : 0,
        absolute: sample.absolute ?? false,
        timestamp,
      });
    },

    emitClutch(sample: Partial<ClutchSample>): void {
      if (!activeHandlers) {
        return;
      }
      const timestamp = resolveTimestamp(sample.timestamp);
      activeHandlers.onClutch?.({
        active: sample.active ?? false,
        pointerId: sample.pointerId !== undefined ? sample.pointerId : 1,
        clientX: sample.clientX ?? 300,
        clientY: sample.clientY ?? 600,
        contactArea: sample.contactArea ?? 100,
        handedness: sample.handedness ?? 'right',
        timestamp,
      });
    },

    simulateGesture(gesture: DiscreteGestureType, simOptions?: SimulateGestureOptions): void {
      if (!activeHandlers) {
        return;
      }

      let startTs: number;
      if (simOptions?.timestamp !== undefined) {
        startTs = simOptions.timestamp;
      } else if (lastGestureEndTimestamp !== null) {
        startTs = Math.max(
          lastTimestamp + FRAME_INTERVAL_MS,
          lastGestureEndTimestamp + COOLDOWN_GAP_MS,
        );
      } else {
        startTs = lastTimestamp + FRAME_INTERVAL_MS;
      }

      const mag = clamp(simOptions?.magnitude ?? 0.5, 0, 1);
      let endTs = startTs;

      if (gesture === 'back-tap' || gesture === 'double-back-tap') {
        const peakZ = simOptions?.peakImpulseMps2 ?? 6.5 + mag * 8.5;
        if (gesture === 'back-tap') {
          endTs = emitBackTapBurst(activeHandlers, startTs, peakZ);
        } else {
          const delayMs = Math.max(FRAME_INTERVAL_MS, simOptions?.doubleTapDelayMs ?? 180);
          const secondStartTs = startTs + delayMs;
          emitBackTapBurst(activeHandlers, startTs, peakZ, secondStartTs);
          endTs = emitBackTapBurst(activeHandlers, secondStartTs, peakZ);
        }
      } else {
        const targetPeakVel = simOptions?.peakVelocityDegPerSec ?? 120 + mag * 200;
        const targetAngle = simOptions?.angleDeg ?? 15 + mag * 35;
        const dtSec = FRAME_INTERVAL_MS / 1000;
        const weights =
          targetPeakVel > 0 && targetAngle > 0
            ? buildFlipWeights(targetAngle / (targetPeakVel * dtSec))
            : [];

        let frameIndex = 0;
        for (const weight of weights) {
          const ts = startTs + frameIndex * FRAME_INTERVAL_MS;
          endTs = ts;
          emitMotionFrame(activeHandlers, {
            acceleration: { ...NEUTRAL_ACCEL },
            accelerationIncludingGravity: { ...UPRIGHT_GRAVITY },
            rotationRate: rotationForDirection(gesture, targetPeakVel * weight),
            intervalMs: FRAME_INTERVAL_MS,
            timestamp: ts,
          });
          frameIndex++;
        }

        if (simOptions?.includeReturn !== false) {
          const returnRate = Math.max(70, targetPeakVel * 0.55);
          for (let i = 0; i < 2; i++) {
            const ts = startTs + frameIndex * FRAME_INTERVAL_MS;
            endTs = ts;
            emitMotionFrame(activeHandlers, {
              acceleration: { ...NEUTRAL_ACCEL },
              accelerationIncludingGravity: { ...UPRIGHT_GRAVITY },
              rotationRate: rotationForDirection(gesture, -returnRate),
              intervalMs: FRAME_INTERVAL_MS,
              timestamp: ts,
            });
            frameIndex++;
          }
        }

        for (let i = 0; i < 5; i++) {
          const ts = startTs + frameIndex * FRAME_INTERVAL_MS;
          endTs = ts;
          emitMotionFrame(activeHandlers, {
            acceleration: { ...NEUTRAL_ACCEL },
            accelerationIncludingGravity: { ...UPRIGHT_GRAVITY },
            rotationRate: { ...NEUTRAL_ROTATION },
            intervalMs: FRAME_INTERVAL_MS,
            timestamp: ts,
          });
          frameIndex++;
        }
      }

      if (endTs > lastTimestamp) {
        lastTimestamp = endTs;
      }
      if (lastGestureEndTimestamp === null || endTs > lastGestureEndTimestamp) {
        lastGestureEndTimestamp = endTs;
      }
    },
  };
}
