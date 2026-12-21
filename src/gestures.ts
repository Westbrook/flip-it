import type {
  AmbientNoiseState,
  BackTapGestureEvent,
  FlipDirectionGestureEvent,
  FlipDirectionGestureType,
  FlipGestureEvent,
  GestureRecognizer,
  GestureRecognizerHooks,
  GestureThresholds,
  MotionSample,
  OrientationSample,
  TiltGestureEvent,
  Vector3,
} from './types.js';

interface ResolvedThresholds {
  readonly flipVelocityDegPerSec: number;
  readonly flipMaxVelocityDegPerSec: number;
  readonly flipMinAngleDeg: number;
  readonly flipMaxAngleDeg: number;
  readonly peakCaptureWindowMs: number;
  readonly flipCooldownMs: number;
  readonly requireReturn: boolean;
  readonly returnWindowMs: number;
  readonly axisDominanceRatio: number;
  readonly backTapImpulseMps2: number;
  readonly backTapMaxImpulseMps2: number;
  readonly backTapMaxRotationDegPerSec: number;
  readonly doubleTapWindowMs: number;
  readonly tiltDeadzoneDeg: number;
  readonly tiltMaxAngleDeg: number;
  readonly autoRecalibrateDelayMs: number;
  readonly autoRecalibrateVelocityDegPerSec: number;
  readonly autoRecalibrateRadiusDeg: number;
  readonly autoRecalibrateWhileClutched: boolean;
  readonly adaptiveNoiseFloor: boolean;
  readonly adaptiveNoiseMargin: number;
  readonly adaptiveNoiseMaxVelocityBoostDegPerSec: number;
  readonly adaptiveNoiseMaxAngleBoostDeg: number;
}

const DEFAULT_THRESHOLDS: ResolvedThresholds = {
  flipVelocityDegPerSec: 80,
  flipMaxVelocityDegPerSec: 320,
  flipMinAngleDeg: 10,
  flipMaxAngleDeg: 50,
  peakCaptureWindowMs: 160,
  flipCooldownMs: 320,
  requireReturn: true,
  returnWindowMs: 360,
  axisDominanceRatio: 1.3,
  backTapImpulseMps2: 5.5,
  backTapMaxImpulseMps2: 15,
  backTapMaxRotationDegPerSec: 45,
  doubleTapWindowMs: 380,
  tiltDeadzoneDeg: 6,
  tiltMaxAngleDeg: 28,
  autoRecalibrateDelayMs: 1200,
  autoRecalibrateVelocityDegPerSec: 18,
  autoRecalibrateRadiusDeg: 4,
  autoRecalibrateWhileClutched: false,
  adaptiveNoiseFloor: false,
  adaptiveNoiseMargin: 2.2,
  adaptiveNoiseMaxVelocityBoostDegPerSec: 70,
  adaptiveNoiseMaxAngleBoostDeg: 8,
};

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const PEAK_DECAY_RATIO = 0.65;
const REBOUND_NEUTRAL_VEL_DEG_PER_SEC = 25;
const REBOUND_NEUTRAL_HOLD_MS = 60;
const BACK_TAP_REFRACTORY_MS = 70;
const GRAVITY_HIGH_PASS_TAU_SEC = 0.2;
const DEADZONE_CREEP_TAU_SEC = 3.0;
const NOISE_BUCKET_MS = 50;
const NOISE_RING_SIZE = 40;
const NOISE_MIN_BUCKETS = 8;
const NOISE_RISE_TAU_SEC = 1.0;
const NOISE_FALL_TAU_SEC = 2.0;
const NOISE_ANGLE_PER_VEL = 0.12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function wrap180(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

function angleBetweenUnitVectorsDeg(a: Vector3, b: Vector3): number {
  const dot = clamp(a.x * b.x + a.y * b.y + a.z * b.z, -1, 1);
  return Math.acos(dot) * RAD_TO_DEG;
}

function isFiniteVector(v: Vector3 | null | undefined): v is Vector3 {
  return v != null && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function normalizeVector(v: Vector3): Vector3 | null {
  const mag = Math.hypot(v.x, v.y, v.z);
  if (!Number.isFinite(mag) || mag < 1e-3) {
    return null;
  }
  return { x: v.x / mag, y: v.y / mag, z: v.z / mag };
}

function oppositeFlip(type: FlipDirectionGestureType): FlipDirectionGestureType {
  switch (type) {
    case 'flip-left':
      return 'flip-right';
    case 'flip-right':
      return 'flip-left';
    case 'flip-up':
      return 'flip-down';
    case 'flip-down':
      return 'flip-up';
  }
}

function smoothingFactor(dtSec: number, cutoffHz: number): number {
  const r = 2 * Math.PI * cutoffHz * dtSec;
  return r / (r + 1);
}

/**
 * Scalar 1€ (One Euro) adaptive low-pass filter for lag-free tilt smoothing.
 */
class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private initialized = false;
  private xPrev = 0;
  private dxPrev = 0;

  constructor(minCutoff = 1.6, beta = 0.06, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(value: number, dtSec: number): number {
    if (!Number.isFinite(value)) {
      return this.xPrev;
    }
    if (!this.initialized) {
      this.initialized = true;
      this.xPrev = value;
      this.dxPrev = 0;
      return value;
    }

    const safeDt = Math.max(dtSec, 1e-3);
    const dx = (value - this.xPrev) / safeDt;
    const alphaD = smoothingFactor(safeDt, this.dCutoff);
    const dxHat = alphaD * dx + (1 - alphaD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const alpha = smoothingFactor(safeDt, cutoff);
    const xHat = alpha * value + (1 - alpha) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }

  reset(): void {
    this.initialized = false;
    this.xPrev = 0;
    this.dxPrev = 0;
  }
}

interface FlipCaptureState {
  readonly startTimestamp: number;
  readonly firstDtMs: number;
  lastTimestamp: number;
  peakAlphaDegPerSec: number;
  peakBetaDegPerSec: number;
  sumAlphaDeg: number;
  sumBetaDeg: number;
  primaryPeakDegPerSec: number;
  dominantAxis: 'roll' | 'pitch';
  dominantSign: 1 | -1;
}

interface PendingReturnState {
  readonly event: FlipDirectionGestureEvent;
  readonly axis: 'roll' | 'pitch';
  readonly returnSign: 1 | -1;
  readonly expiresAt: number;
  readonly returnThresholdDegPerSec: number;
}

function applyTiltDeadzone(angleDeg: number, deadzoneDeg: number, maxAngleDeg: number): number {
  const absAngle = Math.abs(angleDeg);
  if (absAngle <= deadzoneDeg) {
    return 0;
  }
  const span = Math.max(1e-6, maxAngleDeg - deadzoneDeg);
  const normalized = clamp((absAngle - deadzoneDeg) / span, 0, 1);
  return angleDeg < 0 ? -normalized : normalized;
}

function computeRollDeg(g: Vector3): number {
  return Math.atan2(-g.x, Math.hypot(g.y, g.z)) * RAD_TO_DEG;
}

function computePitchDeg(g: Vector3): number {
  return Math.atan2(g.y, g.z) * RAD_TO_DEG;
}

export function createGestureRecognizer(
  options?: GestureThresholds,
  hooks?: GestureRecognizerHooks,
): GestureRecognizer {
  const t: ResolvedThresholds = {
    flipVelocityDegPerSec:
      options?.flipVelocityDegPerSec ?? DEFAULT_THRESHOLDS.flipVelocityDegPerSec,
    flipMaxVelocityDegPerSec:
      options?.flipMaxVelocityDegPerSec ?? DEFAULT_THRESHOLDS.flipMaxVelocityDegPerSec,
    flipMinAngleDeg: options?.flipMinAngleDeg ?? DEFAULT_THRESHOLDS.flipMinAngleDeg,
    flipMaxAngleDeg: options?.flipMaxAngleDeg ?? DEFAULT_THRESHOLDS.flipMaxAngleDeg,
    peakCaptureWindowMs: options?.peakCaptureWindowMs ?? DEFAULT_THRESHOLDS.peakCaptureWindowMs,
    flipCooldownMs: options?.flipCooldownMs ?? DEFAULT_THRESHOLDS.flipCooldownMs,
    requireReturn: options?.requireReturn ?? DEFAULT_THRESHOLDS.requireReturn,
    returnWindowMs: options?.returnWindowMs ?? DEFAULT_THRESHOLDS.returnWindowMs,
    axisDominanceRatio: options?.axisDominanceRatio ?? DEFAULT_THRESHOLDS.axisDominanceRatio,
    backTapImpulseMps2: options?.backTapImpulseMps2 ?? DEFAULT_THRESHOLDS.backTapImpulseMps2,
    backTapMaxImpulseMps2:
      options?.backTapMaxImpulseMps2 ?? DEFAULT_THRESHOLDS.backTapMaxImpulseMps2,
    backTapMaxRotationDegPerSec:
      options?.backTapMaxRotationDegPerSec ?? DEFAULT_THRESHOLDS.backTapMaxRotationDegPerSec,
    doubleTapWindowMs: options?.doubleTapWindowMs ?? DEFAULT_THRESHOLDS.doubleTapWindowMs,
    tiltDeadzoneDeg: options?.tiltDeadzoneDeg ?? DEFAULT_THRESHOLDS.tiltDeadzoneDeg,
    tiltMaxAngleDeg: options?.tiltMaxAngleDeg ?? DEFAULT_THRESHOLDS.tiltMaxAngleDeg,
    autoRecalibrateDelayMs:
      options?.autoRecalibrateDelayMs ?? DEFAULT_THRESHOLDS.autoRecalibrateDelayMs,
    autoRecalibrateVelocityDegPerSec:
      options?.autoRecalibrateVelocityDegPerSec ??
      DEFAULT_THRESHOLDS.autoRecalibrateVelocityDegPerSec,
    autoRecalibrateRadiusDeg:
      options?.autoRecalibrateRadiusDeg ?? DEFAULT_THRESHOLDS.autoRecalibrateRadiusDeg,
    autoRecalibrateWhileClutched:
      options?.autoRecalibrateWhileClutched ?? DEFAULT_THRESHOLDS.autoRecalibrateWhileClutched,
    adaptiveNoiseFloor: options?.adaptiveNoiseFloor ?? DEFAULT_THRESHOLDS.adaptiveNoiseFloor,
    adaptiveNoiseMargin: options?.adaptiveNoiseMargin ?? DEFAULT_THRESHOLDS.adaptiveNoiseMargin,
    adaptiveNoiseMaxVelocityBoostDegPerSec:
      options?.adaptiveNoiseMaxVelocityBoostDegPerSec ??
      DEFAULT_THRESHOLDS.adaptiveNoiseMaxVelocityBoostDegPerSec,
    adaptiveNoiseMaxAngleBoostDeg:
      options?.adaptiveNoiseMaxAngleBoostDeg ?? DEFAULT_THRESHOLDS.adaptiveNoiseMaxAngleBoostDeg,
  };

  const rollFilter = new OneEuroFilter(1.6, 0.06, 1.0);
  const pitchFilter = new OneEuroFilter(1.6, 0.06, 1.0);

  let clutched = false;
  let degradedGyro = false;
  let hasSeenAccelGravity = false;

  let prevMotionTimestamp: number | null = null;
  let prevOrientationTimestamp: number | null = null;

  // Ambient noise-floor ring buffer state
  const noiseRing = new Float64Array(NOISE_RING_SIZE);
  const noiseScratch: number[] = [];
  let noiseHead = 0;
  let noiseCount = 0;
  let bucketPeakRate = 0;
  let bucketStartTs: number | null = null;
  let smoothedNoiseDegPerSec = 0;

  function resetNoiseFloor(): void {
    noiseRing.fill(0);
    noiseScratch.length = 0;
    noiseHead = 0;
    noiseCount = 0;
    bucketPeakRate = 0;
    bucketStartTs = null;
    smoothedNoiseDegPerSec = 0;
  }

  function getEffectiveFloors(): { velocityDegPerSec: number; minAngleDeg: number } {
    if (!t.adaptiveNoiseFloor || noiseCount < NOISE_MIN_BUCKETS) {
      return {
        velocityDegPerSec: t.flipVelocityDegPerSec,
        minAngleDeg: t.flipMinAngleDeg,
      };
    }
    const velCeiling = Math.max(
      t.flipVelocityDegPerSec,
      Math.min(
        t.flipMaxVelocityDegPerSec * 0.72,
        t.flipVelocityDegPerSec + t.adaptiveNoiseMaxVelocityBoostDegPerSec,
      ),
    );
    const effectiveVel = clamp(
      Math.max(t.flipVelocityDegPerSec, smoothedNoiseDegPerSec * t.adaptiveNoiseMargin),
      t.flipVelocityDegPerSec,
      velCeiling,
    );
    const angleCeiling = Math.max(
      t.flipMinAngleDeg,
      Math.min(t.flipMaxAngleDeg * 0.6, t.flipMinAngleDeg + t.adaptiveNoiseMaxAngleBoostDeg),
    );
    const effectiveAngle = clamp(
      t.flipMinAngleDeg + (effectiveVel - t.flipVelocityDegPerSec) * NOISE_ANGLE_PER_VEL,
      t.flipMinAngleDeg,
      angleCeiling,
    );
    return {
      velocityDegPerSec: effectiveVel,
      minAngleDeg: effectiveAngle,
    };
  }

  function sampleAmbientNoise(alpha: number, beta: number, dtSec: number, timestamp: number): void {
    if (!t.adaptiveNoiseFloor) {
      return;
    }
    if (
      capture !== null ||
      pendingReturn !== null ||
      (lastFlipTime !== null && timestamp - lastFlipTime < t.flipCooldownMs)
    ) {
      return;
    }
    const primaryRate = Math.max(Math.abs(alpha), Math.abs(beta));
    if (primaryRate <= t.flipVelocityDegPerSec * 1.1) {
      bucketPeakRate = Math.max(bucketPeakRate, primaryRate);
    }
    if (bucketStartTs === null) {
      bucketStartTs = timestamp;
      return;
    }
    if (timestamp - bucketStartTs >= NOISE_BUCKET_MS) {
      noiseRing[noiseHead] = bucketPeakRate;
      noiseHead = (noiseHead + 1) % NOISE_RING_SIZE;
      noiseCount = Math.min(NOISE_RING_SIZE, noiseCount + 1);
      bucketPeakRate = 0;
      bucketStartTs = timestamp;
    }
    if (noiseCount >= NOISE_MIN_BUCKETS) {
      noiseScratch.length = noiseCount;
      for (let i = 0; i < noiseCount; i++) {
        noiseScratch[i] = noiseRing[i] ?? 0;
      }
      noiseScratch.sort((a, b) => a - b);
      const p90Idx = Math.min(noiseCount - 1, Math.floor(noiseCount * 0.9));
      const p90 = noiseScratch[p90Idx] ?? 0;
      const tau = p90 > smoothedNoiseDegPerSec ? NOISE_RISE_TAU_SEC : NOISE_FALL_TAU_SEC;
      const smoothAlpha = dtSec / (tau + dtSec);
      smoothedNoiseDegPerSec += smoothAlpha * (p90 - smoothedNoiseDegPerSec);
    }
  }

  // Stroke capture & rebound-lock state
  let capture: FlipCaptureState | null = null;
  let pendingReturn: PendingReturnState | null = null;
  let lastFlipTime: number | null = null;
  let lockedOppositeType: FlipDirectionGestureType | null = null;
  let neutralSince: number | null = null;
  let neutralHoldSatisfied = false;

  // Gravity state for degraded-gyro derivation, tilt & ongoing auto-recalibration
  let prevDegradedG: Vector3 | null = null;
  let lastUnitG: Vector3 | null = null;
  let baselineG: Vector3 | null = null;
  let wasTiltNonZero = false;
  let stillAnchorG: Vector3 | null = null;
  let stillSumG = { x: 0, y: 0, z: 0 };
  let stillCount = 0;
  let stillSince: number | null = null;

  function resetStillness(): void {
    stillAnchorG = null;
    stillSumG = { x: 0, y: 0, z: 0 };
    stillCount = 0;
    stillSince = null;
  }

  // Back-tap state
  let gravityZLowPass: number | null = null;
  let lastTapTime: number | null = null;
  let previousTapTime: number | null = null;

  function commitFlipEvent(
    event: FlipDirectionGestureEvent,
    emitTimestamp: number,
  ): FlipDirectionGestureEvent {
    lastFlipTime = emitTimestamp;
    lockedOppositeType = oppositeFlip(event.type);
    neutralSince = null;
    neutralHoldSatisfied = false;
    return event;
  }

  function finalizeCapture(
    active: FlipCaptureState,
    endTimestamp: number,
  ): FlipDirectionGestureEvent | null {
    capture = null;
    const absSumBeta = Math.abs(active.sumBetaDeg);
    const absSumAlpha = Math.abs(active.sumAlphaDeg);
    const useRoll = absSumBeta >= absSumAlpha;
    const axis: 'roll' | 'pitch' = useRoll ? 'roll' : 'pitch';
    const dominantAngleDeg = useRoll ? absSumBeta : absSumAlpha;
    const secondaryAngleDeg = useRoll ? absSumAlpha : absSumBeta;
    const dominantPeakVel = useRoll ? active.peakBetaDegPerSec : active.peakAlphaDegPerSec;
    const dominantSum = useRoll ? active.sumBetaDeg : active.sumAlphaDeg;
    const sign: 1 | -1 = dominantSum >= 0 ? 1 : -1;
    const type: FlipDirectionGestureType = useRoll
      ? sign > 0
        ? 'flip-right'
        : 'flip-left'
      : sign > 0
        ? 'flip-down'
        : 'flip-up';

    if (lockedOppositeType === type) {
      return null;
    }
    const floors = getEffectiveFloors();
    if (dominantPeakVel < floors.velocityDegPerSec) {
      return null;
    }
    if (dominantAngleDeg < floors.minAngleDeg) {
      return null;
    }
    if (
      t.axisDominanceRatio > 1 &&
      secondaryAngleDeg > 0 &&
      dominantAngleDeg < t.axisDominanceRatio * secondaryAngleDeg
    ) {
      return null;
    }

    const velSpan = Math.max(1, t.flipMaxVelocityDegPerSec - floors.velocityDegPerSec);
    const angleSpan = Math.max(1, t.flipMaxAngleDeg - floors.minAngleDeg);
    const normVel = clamp((dominantPeakVel - floors.velocityDegPerSec) / velSpan, 0, 1);
    const normAngle = clamp((dominantAngleDeg - floors.minAngleDeg) / angleSpan, 0, 1);
    const magnitude = clamp(0.5 * normVel + 0.5 * normAngle, 0, 1);
    const durationMs = Math.max(active.firstDtMs, endTimestamp - active.startTimestamp);

    const event: FlipDirectionGestureEvent = {
      kind: 'discrete',
      type,
      magnitude,
      peakVelocityDegPerSec: dominantPeakVel,
      angleDeg: dominantAngleDeg,
      durationMs,
      clutched,
      timestamp: endTimestamp,
    };

    if (t.requireReturn) {
      pendingReturn = {
        event,
        axis,
        returnSign: sign === 1 ? -1 : 1,
        expiresAt: endTimestamp + t.returnWindowMs,
        returnThresholdDegPerSec: Math.max(10, floors.velocityDegPerSec * 0.6),
      };
      return null;
    }

    return commitFlipEvent(event, endTimestamp);
  }

  function checkPendingReturn(
    alpha: number,
    beta: number,
    timestamp: number,
    events: FlipGestureEvent[],
  ): boolean {
    if (pendingReturn === null) {
      return false;
    }
    if (timestamp > pendingReturn.expiresAt) {
      pendingReturn = null;
      return false;
    }
    const primaryRate = pendingReturn.axis === 'roll' ? beta : alpha;
    if (primaryRate * pendingReturn.returnSign >= pendingReturn.returnThresholdDegPerSec) {
      const orig = pendingReturn.event;
      const startTs = orig.timestamp - orig.durationMs;
      pendingReturn = null;
      const confirmed = commitFlipEvent(
        {
          ...orig,
          durationMs: Math.max(orig.durationMs, timestamp - startTs),
          timestamp,
        },
        timestamp,
      );
      events.push(confirmed);
    }
    return true;
  }

  function updateReboundLock(alpha: number, beta: number, timestamp: number): void {
    if (lockedOppositeType === null) {
      return;
    }
    const primaryMag = Math.hypot(alpha, beta);
    if (primaryMag < REBOUND_NEUTRAL_VEL_DEG_PER_SEC) {
      if (neutralSince === null) {
        neutralSince = timestamp;
      } else if (timestamp - neutralSince >= REBOUND_NEUTRAL_HOLD_MS) {
        neutralHoldSatisfied = true;
      }
    } else {
      if (neutralSince !== null && timestamp - neutralSince >= REBOUND_NEUTRAL_HOLD_MS) {
        neutralHoldSatisfied = true;
      }
      neutralSince = null;
    }

    const cooldownElapsed = lastFlipTime === null || timestamp - lastFlipTime >= t.flipCooldownMs;
    if (cooldownElapsed && neutralHoldSatisfied) {
      lockedOppositeType = null;
      neutralSince = null;
      neutralHoldSatisfied = false;
    }
  }

  function processRotation(
    alpha: number,
    beta: number,
    gamma: number,
    dtMs: number,
    timestamp: number,
    events: FlipGestureEvent[],
  ): void {
    if (!Number.isFinite(alpha) || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
      return;
    }

    // Finalize stale capture if sample gap exceeded peakCaptureWindowMs
    if (capture !== null && timestamp - capture.lastTimestamp > t.peakCaptureWindowMs) {
      const finalized = finalizeCapture(capture, capture.lastTimestamp);
      if (finalized !== null) {
        events.push(finalized);
      }
    }

    updateReboundLock(alpha, beta, timestamp);

    if (checkPendingReturn(alpha, beta, timestamp, events)) {
      return;
    }

    if (capture !== null) {
      const primaryRate = capture.dominantAxis === 'roll' ? beta : alpha;
      const signedRate = primaryRate * capture.dominantSign;

      // Condition 2: running dominant axis reverses sign
      if (signedRate < 0) {
        const finalized = finalizeCapture(capture, timestamp);
        if (finalized !== null) {
          events.push(finalized);
        } else {
          // If requireReturn queued a pendingReturn, test this reversal frame immediately
          checkPendingReturn(alpha, beta, timestamp, events);
        }
        updateReboundLock(alpha, beta, timestamp);
        return;
      }

      const absAlpha = Math.abs(alpha);
      const absBeta = Math.abs(beta);
      const currentMaxRate = Math.max(absAlpha, absBeta);
      const dtSec = dtMs / 1000;

      capture.sumAlphaDeg += alpha * dtSec;
      capture.sumBetaDeg += beta * dtSec;
      if (absAlpha > capture.peakAlphaDegPerSec) {
        capture.peakAlphaDegPerSec = absAlpha;
      }
      if (absBeta > capture.peakBetaDegPerSec) {
        capture.peakBetaDegPerSec = absBeta;
      }
      if (currentMaxRate > capture.primaryPeakDegPerSec) {
        capture.primaryPeakDegPerSec = currentMaxRate;
      }
      const nextUseRoll = Math.abs(capture.sumBetaDeg) >= Math.abs(capture.sumAlphaDeg);
      capture.dominantAxis = nextUseRoll ? 'roll' : 'pitch';
      capture.dominantSign = (nextUseRoll ? capture.sumBetaDeg : capture.sumAlphaDeg) >= 0 ? 1 : -1;
      capture.lastTimestamp = timestamp;

      // Condition 1 (velocity drops below 65% of peak) or Condition 3 (window elapsed)
      if (
        currentMaxRate < PEAK_DECAY_RATIO * capture.primaryPeakDegPerSec ||
        timestamp - capture.startTimestamp >= t.peakCaptureWindowMs
      ) {
        const finalized = finalizeCapture(capture, timestamp);
        if (finalized !== null) {
          events.push(finalized);
        }
        updateReboundLock(alpha, beta, timestamp);
      }
      return;
    }

    // Cooldown suppresses all new flips
    if (lastFlipTime !== null && timestamp - lastFlipTime < t.flipCooldownMs) {
      return;
    }

    const dtSec = dtMs / 1000;
    sampleAmbientNoise(alpha, beta, dtSec, timestamp);

    const absBeta = Math.abs(beta);
    const absAlpha = Math.abs(alpha);
    const initialMaxRate = Math.max(absBeta, absAlpha);
    const floors = getEffectiveFloors();
    if (initialMaxRate < floors.velocityDegPerSec) {
      return;
    }

    const initUseRoll = absBeta >= absAlpha;
    const initSign: 1 | -1 = (initUseRoll ? beta : alpha) >= 0 ? 1 : -1;

    capture = {
      startTimestamp: timestamp,
      firstDtMs: dtMs,
      lastTimestamp: timestamp,
      peakAlphaDegPerSec: absAlpha,
      peakBetaDegPerSec: absBeta,
      sumAlphaDeg: alpha * dtSec,
      sumBetaDeg: beta * dtSec,
      primaryPeakDegPerSec: initialMaxRate,
      dominantAxis: initUseRoll ? 'roll' : 'pitch',
      dominantSign: initSign,
    };
  }

  function processBackTap(
    sample: MotionSample,
    totalAngularRate: number,
    dtSec: number,
    events: FlipGestureEvent[],
  ): void {
    let zImpulse: number | null = null;
    if (sample.acceleration !== null && Number.isFinite(sample.acceleration.z)) {
      zImpulse = sample.acceleration.z;
    } else if (
      sample.accelerationIncludingGravity !== null &&
      Number.isFinite(sample.accelerationIncludingGravity.z)
    ) {
      const gz = sample.accelerationIncludingGravity.z;
      if (gravityZLowPass === null) {
        gravityZLowPass = gz;
        zImpulse = 0;
      } else {
        zImpulse = gz - gravityZLowPass;
        const alpha = dtSec / (GRAVITY_HIGH_PASS_TAU_SEC + dtSec);
        gravityZLowPass += alpha * (gz - gravityZLowPass);
      }
    }

    if (zImpulse === null) {
      return;
    }

    const peakZ = Math.abs(zImpulse);
    if (peakZ < t.backTapImpulseMps2) {
      return;
    }

    if (totalAngularRate >= t.backTapMaxRotationDegPerSec) {
      return;
    }

    const timestamp = sample.timestamp;
    if (lastTapTime !== null && timestamp - lastTapTime < BACK_TAP_REFRACTORY_MS) {
      return;
    }

    const span = Math.max(1, t.backTapMaxImpulseMps2 - t.backTapImpulseMps2);
    const magnitude = clamp((peakZ - t.backTapImpulseMps2) / span, 0, 1);

    const singleEvent: BackTapGestureEvent = {
      kind: 'discrete',
      type: 'back-tap',
      magnitude,
      peakImpulseMps2: peakZ,
      clutched,
      timestamp,
    };
    events.push(singleEvent);

    if (
      previousTapTime !== null &&
      timestamp - previousTapTime >= BACK_TAP_REFRACTORY_MS &&
      timestamp - previousTapTime <= t.doubleTapWindowMs
    ) {
      const doubleEvent: BackTapGestureEvent = {
        kind: 'discrete',
        type: 'double-back-tap',
        magnitude,
        peakImpulseMps2: peakZ,
        clutched,
        timestamp,
      };
      events.push(doubleEvent);
      previousTapTime = null;
    } else {
      previousTapTime = timestamp;
    }

    lastTapTime = timestamp;
  }

  function processTilt(
    unitG: Vector3,
    dtSec: number,
    timestamp: number,
    totalAngularRate: number,
    events: FlipGestureEvent[],
  ): void {
    lastUnitG = unitG;
    if (baselineG === null) {
      baselineG = unitG;
      rollFilter.filter(0, dtSec);
      pitchFilter.filter(0, dtSec);
      resetStillness();
      return;
    }

    const autoRecalActive =
      t.autoRecalibrateDelayMs > 0 &&
      (t.autoRecalibrateWhileClutched || !clutched) &&
      capture === null;

    if (!autoRecalActive) {
      resetStillness();
    } else {
      const velOk = totalAngularRate < t.autoRecalibrateVelocityDegPerSec;
      const coneOk =
        stillAnchorG === null ||
        angleBetweenUnitVectorsDeg(unitG, stillAnchorG) <= t.autoRecalibrateRadiusDeg;

      if (!velOk) {
        resetStillness();
      } else if (!coneOk || stillAnchorG === null) {
        stillAnchorG = unitG;
        stillSumG = { x: unitG.x, y: unitG.y, z: unitG.z };
        stillCount = 1;
        stillSince = timestamp;
      } else {
        stillSumG.x += unitG.x;
        stillSumG.y += unitG.y;
        stillSumG.z += unitG.z;
        stillCount += 1;

        if (stillSince !== null && timestamp - stillSince >= t.autoRecalibrateDelayMs) {
          const settledG = stillCount > 0 ? (normalizeVector(stillSumG) ?? unitG) : unitG;
          const baselineOffsetDeg = angleBetweenUnitVectorsDeg(settledG, baselineG);
          baselineG = settledG;
          resetStillness();

          const shouldNotify =
            wasTiltNonZero || baselineOffsetDeg >= Math.max(2, t.tiltDeadzoneDeg * 0.5);
          if (shouldNotify) {
            rollFilter.reset();
            pitchFilter.reset();
            rollFilter.filter(0, dtSec);
            pitchFilter.filter(0, dtSec);
            hooks?.onAutoRecalibrate?.(timestamp);

            if (wasTiltNonZero) {
              events.push({
                kind: 'continuous',
                type: 'tilt',
                tiltX: 0,
                tiltY: 0,
                deltaRollDeg: 0,
                deltaPitchDeg: 0,
                clutched,
                timestamp,
              });
              wasTiltNonZero = false;
            }
            return;
          }
        }
      }
    }

    const rawDeltaRoll = wrap180(computeRollDeg(unitG) - computeRollDeg(baselineG));
    const hasValidPitchPlane =
      Math.hypot(unitG.y, unitG.z) > 1e-3 && Math.hypot(baselineG.y, baselineG.z) > 1e-3;
    const rawDeltaPitch = hasValidPitchPlane
      ? wrap180(computePitchDeg(unitG) - computePitchDeg(baselineG))
      : 0;

    const deltaRollDeg = rollFilter.filter(rawDeltaRoll, dtSec);
    const deltaPitchDeg = pitchFilter.filter(rawDeltaPitch, dtSec);

    const tiltX = applyTiltDeadzone(deltaRollDeg, t.tiltDeadzoneDeg, t.tiltMaxAngleDeg);
    const tiltY = applyTiltDeadzone(deltaPitchDeg, t.tiltDeadzoneDeg, t.tiltMaxAngleDeg);

    const isNonZero = tiltX !== 0 || tiltY !== 0;
    if (isNonZero || wasTiltNonZero) {
      const tiltEvent: TiltGestureEvent = {
        kind: 'continuous',
        type: 'tilt',
        tiltX,
        tiltY,
        deltaRollDeg,
        deltaPitchDeg,
        clutched,
        timestamp,
      };
      events.push(tiltEvent);
    } else if (autoRecalActive && totalAngularRate < t.autoRecalibrateVelocityDegPerSec) {
      // Tier 2: Silent deadzone creep tracking to follow gradual posture drift
      const alpha = dtSec / (DEADZONE_CREEP_TAU_SEC + dtSec);
      const blended = normalizeVector({
        x: baselineG.x + alpha * (unitG.x - baselineG.x),
        y: baselineG.y + alpha * (unitG.y - baselineG.y),
        z: baselineG.z + alpha * (unitG.z - baselineG.z),
      });
      if (blended !== null) {
        baselineG = blended;
      }
    }
    wasTiltNonZero = isNonZero;
  }

  return {
    pushMotion(sample: MotionSample): readonly FlipGestureEvent[] {
      const events: FlipGestureEvent[] = [];

      const elapsedMs =
        prevMotionTimestamp !== null && sample.timestamp > prevMotionTimestamp
          ? sample.timestamp - prevMotionTimestamp
          : 0;
      const dtMs = clamp(
        sample.intervalMs > 0 ? sample.intervalMs : elapsedMs > 0 ? elapsedMs : 16,
        1,
        100,
      );
      const dtSec = dtMs / 1000;
      const filterDtSec = clamp(elapsedMs > 0 ? elapsedMs : dtMs, 1, 1000) / 1000;
      prevMotionTimestamp = sample.timestamp;

      const unitG = isFiniteVector(sample.accelerationIncludingGravity)
        ? normalizeVector(sample.accelerationIncludingGravity)
        : null;

      if (unitG !== null) {
        hasSeenAccelGravity = true;
      }

      let alpha = 0;
      let beta = 0;
      let gamma = 0;
      let hasRotation = false;

      if (
        sample.rotationRate !== null &&
        Number.isFinite(sample.rotationRate.alpha) &&
        Number.isFinite(sample.rotationRate.beta) &&
        Number.isFinite(sample.rotationRate.gamma)
      ) {
        degradedGyro = false;
        alpha = sample.rotationRate.alpha;
        beta = sample.rotationRate.beta;
        gamma = sample.rotationRate.gamma;
        hasRotation = true;
        prevDegradedG = unitG;
      } else if (sample.rotationRate === null && unitG !== null) {
        degradedGyro = true;
        if (prevDegradedG !== null) {
          // gCurr x gPrev points along positive W3C device rotation axis
          const cx = unitG.y * prevDegradedG.z - unitG.z * prevDegradedG.y;
          const cy = unitG.z * prevDegradedG.x - unitG.x * prevDegradedG.z;
          const cz = unitG.x * prevDegradedG.y - unitG.y * prevDegradedG.x;
          const crossMag = Math.hypot(cx, cy, cz);
          const dot = clamp(
            unitG.x * prevDegradedG.x + unitG.y * prevDegradedG.y + unitG.z * prevDegradedG.z,
            -1,
            1,
          );
          if (crossMag > 1e-6) {
            const angleRad = Math.atan2(crossMag, dot);
            const scaleDegPerSec = (angleRad * RAD_TO_DEG) / (crossMag * dtSec);
            alpha = cx * scaleDegPerSec;
            beta = cy * scaleDegPerSec;
            gamma = cz * scaleDegPerSec;
          }
          hasRotation = true;
        }
        prevDegradedG = unitG;
      }

      if (hasRotation) {
        processRotation(alpha, beta, gamma, dtMs, sample.timestamp, events);
      }

      const totalAngularRate = hasRotation ? Math.hypot(alpha, beta, gamma) : 0;
      processBackTap(sample, totalAngularRate, dtSec, events);

      if (unitG !== null) {
        processTilt(unitG, filterDtSec, sample.timestamp, totalAngularRate, events);
      }

      return events;
    },

    pushOrientation(sample: OrientationSample): readonly FlipGestureEvent[] {
      if (hasSeenAccelGravity) {
        return [];
      }
      if (
        sample.beta === null ||
        sample.gamma === null ||
        !Number.isFinite(sample.beta) ||
        !Number.isFinite(sample.gamma)
      ) {
        return [];
      }

      const elapsedMs =
        prevOrientationTimestamp !== null && sample.timestamp > prevOrientationTimestamp
          ? sample.timestamp - prevOrientationTimestamp
          : 16;
      prevOrientationTimestamp = sample.timestamp;
      const dtSec = clamp(elapsedMs, 1, 1000) / 1000;

      const betaRad = sample.beta * DEG_TO_RAD;
      const gammaRad = sample.gamma * DEG_TO_RAD;
      const unitG = normalizeVector({
        x: -Math.sin(gammaRad) * Math.cos(betaRad),
        y: Math.sin(betaRad),
        z: Math.cos(gammaRad) * Math.cos(betaRad),
      });

      if (unitG === null) {
        return [];
      }

      const events: FlipGestureEvent[] = [];
      processTilt(unitG, dtSec, sample.timestamp, 0, events);
      return events;
    },

    setClutched(active: boolean): void {
      const activating = !clutched && active;
      clutched = active;
      if (activating) {
        this.recalibrate();
      }
    },

    isDegradedGyro(): boolean {
      return degradedGyro;
    },

    getAmbientNoiseState(): AmbientNoiseState {
      const floors = getEffectiveFloors();
      return {
        enabled: t.adaptiveNoiseFloor,
        noiseDegPerSec: smoothedNoiseDegPerSec,
        effectiveFlipVelocityDegPerSec: floors.velocityDegPerSec,
        effectiveFlipMinAngleDeg: floors.minAngleDeg,
      };
    },

    recalibrate(): void {
      baselineG = lastUnitG;
      rollFilter.reset();
      pitchFilter.reset();
      resetStillness();
    },

    reset(): void {
      rollFilter.reset();
      pitchFilter.reset();
      clutched = false;
      degradedGyro = false;
      hasSeenAccelGravity = false;
      prevMotionTimestamp = null;
      prevOrientationTimestamp = null;
      resetNoiseFloor();
      capture = null;
      pendingReturn = null;
      lastFlipTime = null;
      lockedOppositeType = null;
      neutralSince = null;
      neutralHoldSatisfied = false;
      prevDegradedG = null;
      lastUnitG = null;
      baselineG = null;
      wasTiltNonZero = false;
      resetStillness();
      gravityZLowPass = null;
      lastTapTime = null;
      previousTapTime = null;
    },
  };
}
