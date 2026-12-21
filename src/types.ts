/**
 * Locked public TypeScript contract for `flip-it`.
 *
 * Coordinate & rotation conventions follow the W3C Device Orientation and Motion spec:
 * - `rotationRate.alpha`: pitch rate around X-axis (deg/s); `+` = nod top toward user (`flip-down`), `-` = flick top away (`flip-up`)
 * - `rotationRate.beta`: roll rate around Y-axis (deg/s); `+` = roll right (`flip-right`), `-` = roll left (`flip-left`)
 * - `rotationRate.gamma`: yaw rate around Z-axis (deg/s; flat twist)
 */

export interface Vector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface RotationRate {
  /** Pitch rate around device X-axis (deg/s) */
  readonly alpha: number;
  /** Roll rate around device Y-axis (deg/s) */
  readonly beta: number;
  /** Yaw rate around device Z-axis (deg/s) */
  readonly gamma: number;
}

export type Handedness = 'left' | 'right' | 'unknown';

export interface MotionSample {
  readonly acceleration: Vector3 | null;
  readonly accelerationIncludingGravity: Vector3 | null;
  readonly rotationRate: RotationRate | null;
  readonly intervalMs: number;
  readonly timestamp: number;
}

export interface OrientationSample {
  readonly alpha: number | null;
  readonly beta: number | null;
  readonly gamma: number | null;
  readonly absolute: boolean;
  readonly timestamp: number;
}

export interface ClutchSample {
  readonly active: boolean;
  readonly pointerId: number | null;
  readonly clientX: number;
  readonly clientY: number;
  /** Approximate touch contact patch area in CSS px^2 */
  readonly contactArea: number;
  readonly handedness: Handedness;
  readonly timestamp: number;
}

export interface SensorCapabilities {
  readonly isBrowser: boolean;
  readonly isSecureContext: boolean;
  readonly hasDeviceMotion: boolean;
  readonly hasDeviceOrientation: boolean;
  readonly hasGenericSensors: boolean;
  readonly requiresPermissionPrompt: boolean;
  readonly hasVibration: boolean;
  readonly hasWakeLock: boolean;
}

export type FlipErrorCode =
  | 'SSR_UNAVAILABLE'
  | 'INSECURE_CONTEXT'
  | 'SENSORS_UNSUPPORTED'
  | 'USER_ACTIVATION_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'POLICY_BLOCKED'
  | 'SENSOR_SILENT';

export interface FlipError {
  readonly code: FlipErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}

export type FlipResult<T, E = FlipError> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export interface SensorSourceHandlers {
  onMotion: (sample: MotionSample) => void;
  onOrientation: (sample: OrientationSample) => void;
  onClutch?: (sample: ClutchSample) => void;
  onError?: (error: FlipError) => void;
}

/** Injectable hardware or virtual sensor stream */
export interface SensorSource {
  requestPermission?(): Promise<FlipResult<'granted'>>;
  start(handlers: SensorSourceHandlers): FlipResult<void>;
  stop(): void;
}

export type FlipDirectionGestureType = 'flip-left' | 'flip-right' | 'flip-up' | 'flip-down';

export type BackTapGestureType = 'back-tap' | 'double-back-tap';

export type DiscreteGestureType = FlipDirectionGestureType | BackTapGestureType;

export interface FlipDirectionGestureEvent {
  readonly kind: 'discrete';
  readonly type: FlipDirectionGestureType;
  /** Normalized scalar strength in [0, 1] between floor and ceiling thresholds */
  readonly magnitude: number;
  /** Peak angular velocity on the primary flip axis (deg/s) */
  readonly peakVelocityDegPerSec: number;
  /** Integrated angular excursion of the flip stroke (degrees) */
  readonly angleDeg: number;
  /** Stroke duration from threshold crossing to peak capture (ms) */
  readonly durationMs: number;
  readonly clutched: boolean;
  readonly timestamp: number;
}

export interface BackTapGestureEvent {
  readonly kind: 'discrete';
  readonly type: BackTapGestureType;
  /** Normalized scalar strength in [0, 1] */
  readonly magnitude: number;
  /** Peak linear Z-axis impulse (m/s^2) */
  readonly peakImpulseMps2: number;
  readonly clutched: boolean;
  readonly timestamp: number;
}

export type DiscreteGestureEvent = FlipDirectionGestureEvent | BackTapGestureEvent;

export interface TiltGestureEvent {
  readonly kind: 'continuous';
  readonly type: 'tilt';
  /** Normalized roll relative to baseline in [-1, 1] (left = negative, right = positive) */
  readonly tiltX: number;
  /** Normalized pitch relative to baseline in [-1, 1] (up/away = negative, down/toward = positive) */
  readonly tiltY: number;
  readonly deltaRollDeg: number;
  readonly deltaPitchDeg: number;
  readonly clutched: boolean;
  readonly timestamp: number;
}

export type FlipGestureEvent = DiscreteGestureEvent | TiltGestureEvent;

export type DefaultFlipCommand =
  | 'next'
  | 'prev'
  | 'next-region'
  | 'prev-region'
  | 'activate'
  | 'dismiss'
  | 'scroll-up'
  | 'scroll-down'
  | 'recalibrate';

export type ClutchMode = 'optional' | 'required' | 'disabled';
export type NavigationMode = 'cycle' | 'spatial' | 'headless';
export type ControllerStatus =
  'idle' | 'starting' | 'active' | 'paused' | 'degraded' | 'error' | 'destroyed';

export interface FlipTarget {
  readonly element: HTMLElement;
  readonly regionId: string;
  readonly rect: DOMRectReadOnly;
  readonly label: string;
}

export interface GestureThresholds {
  /** Angular velocity floor in deg/s to register a flip (default: 80) */
  readonly flipVelocityDegPerSec?: number;
  /** Angular velocity ceiling in deg/s mapped to magnitude 1.0 (default: 320) */
  readonly flipMaxVelocityDegPerSec?: number;
  /** Minimum integrated rotation angle in degrees to reject jitter (default: 10) */
  readonly flipMinAngleDeg?: number;
  /** Rotation angle in degrees mapped to magnitude 1.0 (default: 50) */
  readonly flipMaxAngleDeg?: number;
  /** Max stroke capture window in ms to measure peak velocity and angle (default: 160) */
  readonly peakCaptureWindowMs?: number;
  /** Refractory and rebound-lock window after a discrete flip in ms (default: 320) */
  readonly flipCooldownMs?: number;
  /** Require an outbound flick followed by a return motion before emitting a flip (default: true) */
  readonly requireReturn?: boolean;
  /** Max window in ms after an outbound flip peak to detect the return motion (default: 360) */
  readonly returnWindowMs?: number;
  /** Required dominant-to-secondary integrated angle ratio to accept a flip axis; <= 1 disables (default: 1.3) */
  readonly axisDominanceRatio?: number;
  /** Linear Z-acceleration spike floor in m/s^2 for back-tap (default: 5.5) */
  readonly backTapImpulseMps2?: number;
  /** Linear Z-acceleration ceiling in m/s^2 mapped to magnitude 1.0 (default: 15) */
  readonly backTapMaxImpulseMps2?: number;
  /** Max total angular rate in deg/s allowed during back-tap to reject flicks (default: 45) */
  readonly backTapMaxRotationDegPerSec?: number;
  /** Max interval between taps for double-back-tap in ms (default: 380) */
  readonly doubleTapWindowMs?: number;
  /** Deadzone around baseline posture in degrees before continuous tilt emits (default: 6) */
  readonly tiltDeadzoneDeg?: number;
  /** Tilt angle in degrees mapped to full-scale +/-1.0 (default: 28) */
  readonly tiltMaxAngleDeg?: number;
  /** Debounce window in ms for ongoing stillness posture recapture; 0 disables (default: 1200) */
  readonly autoRecalibrateDelayMs?: number;
  /** Max total angular rate in deg/s considered settled for auto-recalibration (default: 18) */
  readonly autoRecalibrateVelocityDegPerSec?: number;
  /** Max gravity-vector cone radius in degrees considered settled for auto-recalibration (default: 4) */
  readonly autoRecalibrateRadiusDeg?: number;
  /** Allow ongoing auto-recalibration while thumb-clutched (default: false) */
  readonly autoRecalibrateWhileClutched?: boolean;
  /** Dynamically lift effective flip floors above ambient tremor/walking noise (default: false) */
  readonly adaptiveNoiseFloor?: boolean;
  /** Multiplier over ambient p90 angular rate when computing effective velocity floor (default: 2.2) */
  readonly adaptiveNoiseMargin?: number;
  /** Maximum velocity floor increase above flipVelocityDegPerSec in deg/s (default: 70) */
  readonly adaptiveNoiseMaxVelocityBoostDegPerSec?: number;
  /** Maximum angle floor increase above flipMinAngleDeg in degrees (default: 8) */
  readonly adaptiveNoiseMaxAngleBoostDeg?: number;
}

export interface ClutchOptions {
  readonly mode?: ClutchMode;
  /** Element or CSS selector acting as clutch surface (default: document.documentElement) */
  readonly root?: HTMLElement | string;
  /** Hold duration before clutch engages in 'optional' mode so quick taps pass through (default: 140) */
  readonly holdDelayMs?: number;
}

export interface NavigatorOptions {
  readonly mode?: NavigationMode;
  /** Root container to scan (default: document.body) */
  readonly root?: HTMLElement;
  /** Custom CSS selector override for interactive targets */
  readonly targetSelector?: string;
  /** Landmark/region selector (default: 'header, nav, main, aside, footer, [role="region"], [data-flip-region]') */
  readonly regionSelector?: string;
  /** Restrict targets to currently visible viewport (default: true) */
  readonly viewportOnly?: boolean;
  /** 'attribute' sets data-flip-active="true"; 'native-focus' also calls element.focus({ preventScroll: true }) */
  readonly focusStrategy?: 'attribute' | 'native-focus';
  /** Scroll step in CSS px for scroll-up / scroll-down commands (default: 240) */
  readonly scrollStepPx?: number;
  /** Enable continuous tilt-to-scroll in 'cycle' mode (default: false) */
  readonly tiltScroll?: boolean;
  /** Optional element to restore active focus onto on the first target refresh */
  readonly initialTarget?: HTMLElement;
}

export interface BrowserSensorSourceOptions {
  readonly win?: Window;
  readonly clutch?: ClutchOptions;
  /** Progressively enhance with Chromium Generic Sensor API when available (default: false) */
  readonly preferGenericSensors?: boolean;
}

export interface WakeLockOptions {
  /** Enable activity-debounced Screen Wake Lock during navigation (default: true) */
  readonly enabled?: boolean;
  /** Idle duration in ms after the last gesture/command before releasing the wake lock (default: 30000) */
  readonly timeoutMs?: number;
}

export interface FlipItOptions<TCommand extends string = DefaultFlipCommand> {
  readonly source?: SensorSource;
  readonly gestures?: GestureThresholds;
  readonly clutch?: ClutchOptions;
  readonly navigator?: NavigatorOptions;
  /** Flat mapping from discrete gestures to commands (pass null to unbind a default gesture) */
  readonly bindings?: Partial<Record<DiscreteGestureType, TCommand | null>>;
  /** Dispatch Split Hybrid CustomEvents onto the DOM when not headless (default: true) */
  readonly dispatchDomEvents?: boolean;
  /** Target for global DOM events (`flip-gesture`, `flip-statechange`, `flip-error`) */
  readonly eventTarget?: EventTarget;
  /** Emit SENSOR_SILENT error if 0 IMU samples arrive within timeout in ms (default: 1500) */
  readonly watchdogTimeoutMs?: number;
  /** Enable progressive haptic confirmation on command/activation (default: true) */
  readonly haptics?: boolean;
  /** Auto-pause sensors when document becomes hidden (default: true) */
  readonly pauseOnHidden?: boolean;
  /** Activity-debounced Screen Wake Lock (default: true with 30000ms timeout) */
  readonly wakeLock?: boolean | WakeLockOptions;
  readonly signal?: AbortSignal;
}

export interface AmbientNoiseState {
  readonly enabled: boolean;
  readonly noiseDegPerSec: number;
  readonly effectiveFlipVelocityDegPerSec: number;
  readonly effectiveFlipMinAngleDeg: number;
}

export interface FlipState {
  readonly status: ControllerStatus;
  readonly clutched: boolean;
  readonly handedness: Handedness;
  readonly activeTarget: FlipTarget | null;
  readonly activeRegionId: string | null;
  readonly targetCount: number;
  readonly degradedGyro: boolean;
  readonly wakeLockActive: boolean;
  readonly ambientNoise: AmbientNoiseState;
}

export interface FlipCommandDetail<TCommand extends string = DefaultFlipCommand> {
  readonly command: TCommand;
  readonly sourceGesture: FlipGestureEvent | null;
  readonly target: FlipTarget | null;
}

export interface FlipActivateDetail<TCommand extends string = DefaultFlipCommand> {
  readonly target: FlipTarget;
  readonly command: TCommand;
  readonly sourceGesture: FlipGestureEvent | null;
}

export interface FlipTargetChangeDetail {
  readonly previous: FlipTarget | null;
  readonly current: FlipTarget | null;
}

export type RecalibrateReason = 'manual' | 'auto' | 'clutch';

export interface FlipRecalibrateDetail {
  readonly reason: RecalibrateReason;
  readonly timestamp: number;
}

export interface FlipEventMap<TCommand extends string = DefaultFlipCommand> {
  'flip-gesture': CustomEvent<FlipGestureEvent>;
  'flip-command': CustomEvent<FlipCommandDetail<TCommand>>;
  'flip-activate': CustomEvent<FlipActivateDetail<TCommand>>;
  'flip-targetchange': CustomEvent<FlipTargetChangeDetail>;
  'flip-statechange': CustomEvent<FlipState>;
  'flip-recalibrate': CustomEvent<FlipRecalibrateDetail>;
  'flip-error': CustomEvent<FlipError>;
}

export type FlipEventListener<E extends Event> =
  ((event: E) => void) | { handleEvent(event: E): void };

export interface FlipController<TCommand extends string = DefaultFlipCommand>
  extends EventTarget,
    Disposable {
  requestPermission(): Promise<FlipResult<'granted'>>;
  start(): Promise<FlipResult<void>>;
  stop(): void;
  pause(): void;
  resume(): void;
  recalibrate(): void;
  dispatch(command: TCommand): boolean;
  refreshTargets(): readonly FlipTarget[];
  getState(): FlipState;
  addEventListener<K extends keyof FlipEventMap<TCommand>>(
    type: K,
    listener: FlipEventListener<FlipEventMap<TCommand>[K]> | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof FlipEventMap<TCommand>>(
    type: K,
    listener: FlipEventListener<FlipEventMap<TCommand>[K]> | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  destroy(): void;
  [Symbol.dispose](): void;
}

export interface GestureRecognizerHooks {
  readonly onAutoRecalibrate?: (timestamp: number) => void;
}

export interface GestureRecognizer {
  pushMotion(sample: MotionSample): readonly FlipGestureEvent[];
  pushOrientation(sample: OrientationSample): readonly FlipGestureEvent[];
  setClutched(active: boolean): void;
  isDegradedGyro(): boolean;
  getAmbientNoiseState?(): AmbientNoiseState;
  recalibrate(): void;
  reset(): void;
}

export type CalibrationPhase = 'light' | 'deep' | 'complete';

export interface CalibrationSample {
  readonly phase: 'light' | 'deep';
  readonly type: FlipDirectionGestureType;
  readonly peakVelocityDegPerSec: number;
  readonly angleDeg: number;
  readonly durationMs: number;
  readonly timestamp: number;
}

export interface CalibrationOptions {
  /** Number of comfortable light navigation flips to capture (default: 3) */
  readonly lightSampleCount?: number;
  /** Number of deliberate deep flips to capture (default: 2) */
  readonly deepSampleCount?: number;
  /** Require return stroke when capturing raw MotionSamples (default: true) */
  readonly requireReturn?: boolean;
}

export interface CalibrationResult {
  readonly thresholds: {
    readonly flipVelocityDegPerSec: number;
    readonly flipMaxVelocityDegPerSec: number;
    readonly flipMinAngleDeg: number;
    readonly flipMaxAngleDeg: number;
  };
  readonly drawerMagnitudeThreshold: number;
  readonly separationQuality: 'good' | 'narrow';
  readonly lightSamples: readonly CalibrationSample[];
  readonly deepSamples: readonly CalibrationSample[];
}

export interface CalibrationProgress {
  readonly phase: CalibrationPhase;
  readonly lightCount: number;
  readonly lightTarget: number;
  readonly deepCount: number;
  readonly deepTarget: number;
  readonly lightSamples: readonly CalibrationSample[];
  readonly deepSamples: readonly CalibrationSample[];
  readonly result: CalibrationResult | null;
}

export interface CalibrationSession {
  pushMotion(sample: MotionSample): CalibrationProgress;
  pushGesture(event: FlipDirectionGestureEvent): CalibrationProgress;
  getProgress(): CalibrationProgress;
  reset(): CalibrationProgress;
}

export interface DomNavigator {
  refresh(): readonly FlipTarget[];
  step(delta: 1 | -1): FlipTarget | null;
  stepRegion(delta: 1 | -1): FlipTarget | null;
  snapToTilt(tiltX: number, tiltY: number): FlipTarget | null;
  activateCurrent(): FlipTarget | null;
  dismissCurrent(): boolean;
  hasDismissibleLayer(): boolean;
  getActiveLayer(): HTMLElement | null;
  scroll(direction: 'up' | 'down', px?: number): void;
  getCurrent(): FlipTarget | null;
  getRoot(): HTMLElement | null;
  /** Sync virtual active focus to a browser-focused element without re-calling focus() */
  syncToElement?(el: HTMLElement): FlipTarget | null;
  destroy(): void;
}

export interface SimulateGestureOptions {
  readonly timestamp?: number;
  /** Desired normalized strength in [0, 1] */
  readonly magnitude?: number;
  /** Override peak angular velocity in deg/s */
  readonly peakVelocityDegPerSec?: number;
  /** Override integrated angular excursion in degrees */
  readonly angleDeg?: number;
  /** Override back-tap impulse in m/s^2 */
  readonly peakImpulseMps2?: number;
  /** Delay between taps for double-back-tap in ms */
  readonly doubleTapDelayMs?: number;
  /** Emit an opposite-sign return stroke after outbound flip frames (default: true) */
  readonly includeReturn?: boolean;
}

export interface VirtualSensorSource extends SensorSource {
  emitMotion(sample: Partial<MotionSample>): void;
  emitOrientation(sample: Partial<OrientationSample>): void;
  emitClutch(sample: Partial<ClutchSample>): void;
  simulateGesture(gesture: DiscreteGestureType, options?: SimulateGestureOptions): void;
}

declare global {
  interface HTMLElementEventMap {
    'flip-gesture': CustomEvent<FlipGestureEvent>;
    'flip-command': CustomEvent<FlipCommandDetail<DefaultFlipCommand>>;
    'flip-activate': CustomEvent<FlipActivateDetail<DefaultFlipCommand>>;
    'flip-targetchange': CustomEvent<FlipTargetChangeDetail>;
    'flip-statechange': CustomEvent<FlipState>;
    'flip-recalibrate': CustomEvent<FlipRecalibrateDetail>;
    'flip-error': CustomEvent<FlipError>;
  }

  interface DocumentEventMap {
    'flip-gesture': CustomEvent<FlipGestureEvent>;
    'flip-command': CustomEvent<FlipCommandDetail<DefaultFlipCommand>>;
    'flip-activate': CustomEvent<FlipActivateDetail<DefaultFlipCommand>>;
    'flip-targetchange': CustomEvent<FlipTargetChangeDetail>;
    'flip-statechange': CustomEvent<FlipState>;
    'flip-recalibrate': CustomEvent<FlipRecalibrateDetail>;
    'flip-error': CustomEvent<FlipError>;
  }
}
