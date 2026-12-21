import { requestSensorPermission } from './capabilities.js';
import type {
  BrowserSensorSourceOptions,
  FlipError,
  FlipResult,
  Handedness,
  RotationRate,
  SensorSource,
  SensorSourceHandlers,
  Vector3,
} from './types.js';

type ScreenAngle = 0 | 90 | 180 | 270;

interface ScreenOrientationLike {
  readonly angle?: number;
}

interface ScreenLike {
  readonly orientation?: ScreenOrientationLike;
}

interface DeviceMotionVectorLike {
  readonly x: number | null;
  readonly y: number | null;
  readonly z: number | null;
}

interface DeviceMotionRotationRateLike {
  readonly alpha: number | null;
  readonly beta: number | null;
  readonly gamma: number | null;
}

interface DeviceMotionEventLike extends Event {
  readonly acceleration?: DeviceMotionVectorLike | null;
  readonly accelerationIncludingGravity?: DeviceMotionVectorLike | null;
  readonly rotationRate?: DeviceMotionRotationRateLike | null;
  readonly interval?: number;
}

interface DeviceOrientationEventLike extends Event {
  readonly alpha?: number | null;
  readonly beta?: number | null;
  readonly gamma?: number | null;
  readonly absolute?: boolean;
}

interface PointerEventLike extends Event {
  readonly pointerId?: number;
  readonly isPrimary?: boolean;
  readonly pointerType?: string;
  readonly button?: number;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly width?: number;
  readonly height?: number;
}

interface GenericSensorLike extends EventTarget {
  readonly x?: number | null;
  readonly y?: number | null;
  readonly z?: number | null;
  readonly timestamp?: number;
  start(): void;
  stop(): void;
}

interface GenericSensorErrorEventLike extends Event {
  readonly error?: unknown;
}

type GenericSensorConstructorLike = new (options?: {
  readonly frequency?: number;
}) => GenericSensorLike;

interface WindowLike extends EventTarget {
  readonly isSecureContext?: boolean;
  readonly innerWidth?: number;
  readonly screen?: ScreenLike;
  readonly document?: Document;
  readonly performance?: { readonly now?: () => number };
  readonly DeviceMotionEvent?: unknown;
  readonly DeviceOrientationEvent?: unknown;
  readonly Gyroscope?: GenericSensorConstructorLike;
  readonly LinearAccelerationSensor?: GenericSensorConstructorLike;
  readonly GravitySensor?: GenericSensorConstructorLike;
}

const DEFAULT_INTERVAL_MS = 1000 / 60;
const GENERIC_SENSOR_FREQUENCY_HZ = 60;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_CLUTCH_HOLD_DELAY_MS = 140;
const CLUTCH_MOVE_CANCEL_PX = 10;

function nz(value: number): number {
  return value === 0 ? 0 : value;
}

function normalizeAngle(angle: number): ScreenAngle {
  if (!Number.isFinite(angle)) {
    return 0;
  }
  const snapped = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  if (snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  return 0;
}

function getScreenAngle(win: WindowLike): ScreenAngle {
  return normalizeAngle(win.screen?.orientation?.angle ?? 0);
}

function remapVector3(
  v: DeviceMotionVectorLike | null | undefined,
  angle: ScreenAngle,
): Vector3 | null {
  if (!v || v.x == null || v.y == null || v.z == null) {
    return null;
  }
  const { x, y, z } = v;
  switch (angle) {
    case 90:
      return { x: nz(-y), y: nz(x), z: nz(z) };
    case 180:
      return { x: nz(-x), y: nz(-y), z: nz(z) };
    case 270:
      return { x: nz(y), y: nz(-x), z: nz(z) };
    default:
      return { x: nz(x), y: nz(y), z: nz(z) };
  }
}

function remapRotationRate(
  r: DeviceMotionRotationRateLike | null | undefined,
  angle: ScreenAngle,
): RotationRate | null {
  if (!r || r.alpha == null || r.beta == null || r.gamma == null) {
    return null;
  }
  const { alpha, beta } = r;
  const gamma = nz(r.gamma);
  switch (angle) {
    case 90:
      return { alpha: nz(-beta), beta: nz(alpha), gamma };
    case 180:
      return { alpha: nz(-alpha), beta: nz(-beta), gamma };
    case 270:
      return { alpha: nz(beta), beta: nz(-alpha), gamma };
    default:
      return { alpha: nz(alpha), beta: nz(beta), gamma };
  }
}

function resolveTimestamp(rawTimestamp: number | undefined, win: WindowLike): number {
  if (typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp) && rawTimestamp > 0) {
    return rawTimestamp;
  }
  return win.performance?.now?.() ?? Date.now();
}

function getErrorName(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { readonly name: unknown }).name;
    return typeof name === 'string' ? name : undefined;
  }
  return undefined;
}

function toFlipError(err: unknown, fallbackMessage: string): FlipError {
  const name = getErrorName(err);
  if (name === 'SecurityError') {
    return {
      code: 'POLICY_BLOCKED',
      message: 'Generic sensor access is blocked by permissions policy or security context.',
      cause: err,
    };
  }
  if (name === 'NotAllowedError') {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Permission to access generic sensors was denied.',
      cause: err,
    };
  }
  return {
    code: 'SENSORS_UNSUPPORTED',
    message: err instanceof Error && err.message ? err.message : fallbackMessage,
    cause: err,
  };
}

function inferHandedness(clientX: number, win: WindowLike): Handedness {
  const width = win.innerWidth;
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    return 'unknown';
  }
  if (clientX < width * 0.4) {
    return 'left';
  }
  if (clientX > width * 0.6) {
    return 'right';
  }
  return 'unknown';
}

function resolveClutchRoot(
  rootOption: HTMLElement | string | undefined,
  win: WindowLike,
): EventTarget | null {
  const doc = win.document;
  if (!doc) {
    return null;
  }
  if (typeof rootOption === 'string') {
    return doc.querySelector(rootOption);
  }
  if (rootOption) {
    return rootOption;
  }
  return doc.documentElement ?? null;
}

function readSensorVector(sensor: GenericSensorLike): DeviceMotionVectorLike | null {
  if (sensor.x == null || sensor.y == null || sensor.z == null) {
    return null;
  }
  return { x: sensor.x, y: sensor.y, z: sensor.z };
}

/**
 * Creates a browser {@link SensorSource} backed by `devicemotion`, `deviceorientation`,
 * optional Chromium Generic Sensor API enhancement, and PointerEvent thumb-clutch tracking.
 */
export function createBrowserSensorSource(options?: BrowserSensorSourceOptions): SensorSource {
  const win = options?.win ?? (typeof window !== 'undefined' ? window : undefined);
  let cleanupFns: Array<() => void> = [];

  function stop(): void {
    const fns = cleanupFns;
    cleanupFns = [];
    for (const fn of fns) {
      fn();
    }
  }

  return {
    requestPermission(): Promise<FlipResult<'granted'>> {
      return requestSensorPermission({ win });
    },

    start(handlers: SensorSourceHandlers): FlipResult<void> {
      stop();

      if (!win) {
        return {
          ok: false,
          error: {
            code: 'SSR_UNAVAILABLE',
            message: 'Cannot start browser sensor source without a Window.',
          },
        };
      }

      const winLike = win as unknown as WindowLike;
      if (!winLike.isSecureContext) {
        return {
          ok: false,
          error: {
            code: 'INSECURE_CONTEXT',
            message: 'Motion and orientation sensors require a secure context (HTTPS).',
          },
        };
      }

      const hasDeviceMotion = 'DeviceMotionEvent' in win && winLike.DeviceMotionEvent != null;
      const hasDeviceOrientation =
        'DeviceOrientationEvent' in win && winLike.DeviceOrientationEvent != null;
      const hasGyroscope = typeof winLike.Gyroscope === 'function';
      const hasLinearAcceleration = typeof winLike.LinearAccelerationSensor === 'function';
      const hasGravity = typeof winLike.GravitySensor === 'function';
      const hasGenericSensors = hasGyroscope || hasLinearAcceleration || hasGravity;

      if (!hasDeviceMotion && !hasDeviceOrientation && !hasGenericSensors) {
        return {
          ok: false,
          error: {
            code: 'SENSORS_UNSUPPORTED',
            message: 'Device motion, orientation, and generic sensor APIs are not supported.',
          },
        };
      }

      let stopped = false;
      cleanupFns.push(() => {
        stopped = true;
      });

      let deviceMotionAttached = false;
      const attachDeviceMotion = (): void => {
        if (stopped || deviceMotionAttached || !hasDeviceMotion) {
          return;
        }
        deviceMotionAttached = true;
        const onDeviceMotion = (event: Event): void => {
          const e = event as DeviceMotionEventLike;
          const angle = getScreenAngle(winLike);
          const intervalMs =
            typeof e.interval === 'number' && Number.isFinite(e.interval) && e.interval > 0
              ? e.interval < 1
                ? e.interval * 1000
                : e.interval
              : DEFAULT_INTERVAL_MS;
          handlers.onMotion({
            acceleration: remapVector3(e.acceleration, angle),
            accelerationIncludingGravity: remapVector3(e.accelerationIncludingGravity, angle),
            rotationRate: remapRotationRate(e.rotationRate, angle),
            intervalMs,
            timestamp: resolveTimestamp(e.timeStamp, winLike),
          });
        };
        winLike.addEventListener('devicemotion', onDeviceMotion);
        cleanupFns.push(() => {
          deviceMotionAttached = false;
          winLike.removeEventListener('devicemotion', onDeviceMotion);
        });
      };

      const activeGenericSensors: Array<{
        readonly sensor: GenericSensorLike;
        readonly onReading: () => void;
        readonly onError: (event: Event) => void;
      }> = [];

      const stopGenericSensors = (): void => {
        while (activeGenericSensors.length > 0) {
          const entry = activeGenericSensors.pop();
          if (!entry) {
            continue;
          }
          entry.sensor.removeEventListener('reading', entry.onReading);
          entry.sensor.removeEventListener('error', entry.onError);
          try {
            entry.sensor.stop();
          } catch {
            // Ignore errors from sensors that failed to start or were already stopped.
          }
        }
      };
      cleanupFns.push(stopGenericSensors);

      const handleGenericSensorFailure = (err: unknown): void => {
        stopGenericSensors();
        if (stopped) {
          return;
        }
        if (hasDeviceMotion) {
          attachDeviceMotion();
        } else {
          handlers.onError?.(toFlipError(err, 'Generic sensor failed to start.'));
        }
      };

      if (options?.preferGenericSensors === true && hasGenericSensors) {
        let latestLinear: DeviceMotionVectorLike | null = null;
        let latestGravity: DeviceMotionVectorLike | null = null;
        let latestRotation: DeviceMotionRotationRateLike | null = null;

        const emitGenericMotion = (timestamp: number): void => {
          if (stopped) {
            return;
          }
          const angle = getScreenAngle(winLike);
          const accelIncludingGravityRaw: DeviceMotionVectorLike | null =
            latestLinear && latestGravity
              ? {
                  x: (latestLinear.x ?? 0) + (latestGravity.x ?? 0),
                  y: (latestLinear.y ?? 0) + (latestGravity.y ?? 0),
                  z: (latestLinear.z ?? 0) + (latestGravity.z ?? 0),
                }
              : latestGravity;

          handlers.onMotion({
            acceleration: remapVector3(latestLinear, angle),
            accelerationIncludingGravity: remapVector3(accelIncludingGravityRaw, angle),
            rotationRate: remapRotationRate(latestRotation, angle),
            intervalMs: DEFAULT_INTERVAL_MS,
            timestamp,
          });
        };

        const startGenericSensor = (
          Ctor: GenericSensorConstructorLike | undefined,
          onRead: (sensor: GenericSensorLike) => void,
        ): boolean => {
          if (!Ctor) {
            return true;
          }
          try {
            const sensor = new Ctor({ frequency: GENERIC_SENSOR_FREQUENCY_HZ });
            const onReading = (): void => {
              onRead(sensor);
            };
            const onError = (event: Event): void => {
              const errorEvent = event as GenericSensorErrorEventLike;
              handleGenericSensorFailure(errorEvent.error ?? event);
            };
            sensor.addEventListener('reading', onReading);
            sensor.addEventListener('error', onError);
            activeGenericSensors.push({ sensor, onReading, onError });
            sensor.start();
            return true;
          } catch (err: unknown) {
            handleGenericSensorFailure(err);
            return false;
          }
        };

        const gyroOk = startGenericSensor(winLike.Gyroscope, (sensor) => {
          const v = readSensorVector(sensor);
          if (v && v.x != null && v.y != null && v.z != null) {
            latestRotation = {
              alpha: v.x * RAD_TO_DEG,
              beta: v.y * RAD_TO_DEG,
              gamma: v.z * RAD_TO_DEG,
            };
          }
          emitGenericMotion(resolveTimestamp(sensor.timestamp, winLike));
        });

        const linearOk =
          gyroOk &&
          startGenericSensor(winLike.LinearAccelerationSensor, (sensor) => {
            const v = readSensorVector(sensor);
            if (v) {
              latestLinear = v;
            }
            emitGenericMotion(resolveTimestamp(sensor.timestamp, winLike));
          });

        if (linearOk) {
          startGenericSensor(winLike.GravitySensor, (sensor) => {
            const v = readSensorVector(sensor);
            if (v) {
              latestGravity = v;
            }
            emitGenericMotion(resolveTimestamp(sensor.timestamp, winLike));
          });
        }
      } else if (hasDeviceMotion) {
        attachDeviceMotion();
      }

      if (hasDeviceOrientation) {
        const onDeviceOrientation = (event: Event): void => {
          const e = event as DeviceOrientationEventLike;
          handlers.onOrientation({
            alpha: e.alpha ?? null,
            beta: e.beta ?? null,
            gamma: e.gamma ?? null,
            absolute: Boolean(e.absolute),
            timestamp: resolveTimestamp(e.timeStamp, winLike),
          });
        };
        winLike.addEventListener('deviceorientation', onDeviceOrientation);
        cleanupFns.push(() => {
          winLike.removeEventListener('deviceorientation', onDeviceOrientation);
        });
      }

      const clutchMode = options?.clutch?.mode ?? 'optional';
      const holdDelayMs = options?.clutch?.holdDelayMs ?? DEFAULT_CLUTCH_HOLD_DELAY_MS;
      if (clutchMode !== 'disabled') {
        const clutchRoot = resolveClutchRoot(options?.clutch?.root, winLike);
        if (clutchRoot) {
          let trackedPointerId: number | null = null;
          let clutchActive = false;
          let pendingTimer: ReturnType<typeof setTimeout> | null = null;
          let downX = 0;
          let downY = 0;
          let lastX = 0;
          let lastY = 0;
          let downContactArea = 1;
          let downHandedness: Handedness = 'unknown';

          const styleTarget = (() => {
            if ('style' in clutchRoot && clutchRoot.style) {
              return clutchRoot as { style: CSSStyleDeclaration };
            }
            const docEl = (
              winLike as WindowLike & {
                document?: { documentElement?: { style?: CSSStyleDeclaration } | null };
              }
            ).document?.documentElement;
            return docEl?.style ? (docEl as { style: CSSStyleDeclaration }) : null;
          })();
          let savedUserSelect: {
            userSelect: string;
            webkitUserSelect: string;
            webkitTouchCallout: string;
          } | null = null;

          const setClutchUserSelectBlocked = (blocked: boolean): void => {
            if (!styleTarget) {
              return;
            }
            const { style } = styleTarget;
            if (blocked) {
              if (!savedUserSelect) {
                savedUserSelect = {
                  userSelect: style.getPropertyValue('user-select'),
                  webkitUserSelect: style.getPropertyValue('-webkit-user-select'),
                  webkitTouchCallout: style.getPropertyValue('-webkit-touch-callout'),
                };
              }
              style.setProperty('user-select', 'none');
              style.setProperty('-webkit-user-select', 'none');
              style.setProperty('-webkit-touch-callout', 'none');
            } else if (savedUserSelect) {
              if (savedUserSelect.userSelect) {
                style.setProperty('user-select', savedUserSelect.userSelect);
              } else {
                style.removeProperty('user-select');
              }
              if (savedUserSelect.webkitUserSelect) {
                style.setProperty('-webkit-user-select', savedUserSelect.webkitUserSelect);
              } else {
                style.removeProperty('-webkit-user-select');
              }
              if (savedUserSelect.webkitTouchCallout) {
                style.setProperty('-webkit-touch-callout', savedUserSelect.webkitTouchCallout);
              } else {
                style.removeProperty('-webkit-touch-callout');
              }
              savedUserSelect = null;
            }
          };

          const clearPendingTimer = (): void => {
            if (pendingTimer !== null) {
              globalThis.clearTimeout(pendingTimer);
              pendingTimer = null;
            }
          };

          const onPointerDown = (event: Event): void => {
            const e = event as PointerEventLike;
            if (e.isPrimary === false) {
              return;
            }
            if (trackedPointerId !== null) {
              return;
            }
            if (e.pointerType === 'mouse' && (e.button ?? 0) !== 0) {
              return;
            }

            const pointerId = typeof e.pointerId === 'number' ? e.pointerId : 0;
            const clientX =
              typeof e.clientX === 'number' && Number.isFinite(e.clientX) ? e.clientX : 0;
            const clientY =
              typeof e.clientY === 'number' && Number.isFinite(e.clientY) ? e.clientY : 0;
            const width =
              typeof e.width === 'number' && Number.isFinite(e.width) && e.width > 0 ? e.width : 1;
            const height =
              typeof e.height === 'number' && Number.isFinite(e.height) && e.height > 0
                ? e.height
                : 1;
            const contactArea = width * height;
            const handedness = inferHandedness(clientX, winLike);

            trackedPointerId = pointerId;
            downX = clientX;
            downY = clientY;
            lastX = clientX;
            lastY = clientY;
            downContactArea = contactArea;
            downHandedness = handedness;

            if (clutchMode === 'optional' && holdDelayMs > 0) {
              pendingTimer = globalThis.setTimeout(() => {
                pendingTimer = null;
                if (stopped || trackedPointerId !== pointerId) {
                  return;
                }
                clutchActive = true;
                setClutchUserSelectBlocked(true);
                handlers.onClutch?.({
                  active: true,
                  pointerId,
                  clientX: lastX,
                  clientY: lastY,
                  contactArea: downContactArea,
                  handedness: downHandedness,
                  timestamp: resolveTimestamp(undefined, winLike),
                });
              }, holdDelayMs);
            } else {
              clutchActive = true;
              setClutchUserSelectBlocked(true);
              handlers.onClutch?.({
                active: true,
                pointerId,
                clientX,
                clientY,
                contactArea,
                handedness,
                timestamp: resolveTimestamp(e.timeStamp, winLike),
              });
            }
          };

          const onPointerMove = (event: Event): void => {
            const e = event as PointerEventLike;
            const pointerId = typeof e.pointerId === 'number' ? e.pointerId : 0;
            if (
              trackedPointerId === null ||
              pointerId !== trackedPointerId ||
              pendingTimer === null
            ) {
              return;
            }
            const clientX =
              typeof e.clientX === 'number' && Number.isFinite(e.clientX) ? e.clientX : lastX;
            const clientY =
              typeof e.clientY === 'number' && Number.isFinite(e.clientY) ? e.clientY : lastY;
            lastX = clientX;
            lastY = clientY;

            if (Math.hypot(clientX - downX, clientY - downY) > CLUTCH_MOVE_CANCEL_PX) {
              clearPendingTimer();
              trackedPointerId = null;
              clutchActive = false;
              setClutchUserSelectBlocked(false);
            }
          };

          const onPointerEnd = (event: Event): void => {
            const e = event as PointerEventLike;
            const pointerId = typeof e.pointerId === 'number' ? e.pointerId : 0;
            if (trackedPointerId === null || pointerId !== trackedPointerId) {
              return;
            }
            clearPendingTimer();
            const wasActive = clutchActive;
            const handedness = downHandedness;
            clutchActive = false;
            trackedPointerId = null;
            setClutchUserSelectBlocked(false);

            if (wasActive) {
              const clientX =
                typeof e.clientX === 'number' && Number.isFinite(e.clientX) ? e.clientX : lastX;
              const clientY =
                typeof e.clientY === 'number' && Number.isFinite(e.clientY) ? e.clientY : lastY;
              handlers.onClutch?.({
                active: false,
                pointerId: null,
                clientX,
                clientY,
                contactArea: 0,
                handedness,
                timestamp: resolveTimestamp(e.timeStamp, winLike),
              });
            }
          };

          clutchRoot.addEventListener('pointerdown', onPointerDown, { passive: true });
          clutchRoot.addEventListener('pointermove', onPointerMove, { passive: true });
          clutchRoot.addEventListener('pointerup', onPointerEnd, { passive: true });
          clutchRoot.addEventListener('pointercancel', onPointerEnd, { passive: true });
          if (clutchRoot !== winLike) {
            winLike.addEventListener('pointermove', onPointerMove, { passive: true });
            winLike.addEventListener('pointerup', onPointerEnd, { passive: true });
            winLike.addEventListener('pointercancel', onPointerEnd, { passive: true });
          }

          cleanupFns.push(() => {
            clearPendingTimer();
            trackedPointerId = null;
            clutchActive = false;
            setClutchUserSelectBlocked(false);
            clutchRoot.removeEventListener('pointerdown', onPointerDown);
            clutchRoot.removeEventListener('pointermove', onPointerMove);
            clutchRoot.removeEventListener('pointerup', onPointerEnd);
            clutchRoot.removeEventListener('pointercancel', onPointerEnd);
            if (clutchRoot !== winLike) {
              winLike.removeEventListener('pointermove', onPointerMove);
              winLike.removeEventListener('pointerup', onPointerEnd);
              winLike.removeEventListener('pointercancel', onPointerEnd);
            }
          });
        }
      }

      return { ok: true, value: undefined };
    },

    stop,
  };
}
