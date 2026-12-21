import { createDomNavigator, triggerHaptic } from './dom.js';
import { createGestureRecognizer } from './gestures.js';
import { createBrowserSensorSource } from './sensors.js';
import type {
  ClutchMode,
  ClutchSample,
  ControllerStatus,
  DefaultFlipCommand,
  DiscreteGestureType,
  DomNavigator,
  FlipActivateDetail,
  FlipCommandDetail,
  FlipController,
  FlipError,
  FlipEventListener,
  FlipEventMap,
  FlipGestureEvent,
  FlipItOptions,
  FlipResult,
  FlipState,
  FlipTarget,
  FlipTargetChangeDetail,
  GestureRecognizer,
  Handedness,
  MotionSample,
  NavigationMode,
  OrientationSample,
  RecalibrateReason,
  SensorSource,
  TiltGestureEvent,
} from './types.js';

const DEFAULT_BINDINGS: Readonly<Record<DiscreteGestureType, DefaultFlipCommand | null>> = {
  'flip-right': 'next',
  'flip-left': 'prev',
  'flip-down': 'activate',
  'double-back-tap': 'activate',
  'flip-up': 'next-region',
  'back-tap': null,
};

const TILT_SCROLL_THRESHOLD = 0.75;
const TILT_SCROLL_INTERVAL_MS = 250;
const DEFAULT_WATCHDOG_TIMEOUT_MS = 1500;
const DEFAULT_WAKE_LOCK_TIMEOUT_MS = 30_000;

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void, options?: { once?: boolean }): void;
}

interface NavigatorWithWakeLock {
  readonly wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

export class FlipItController<TCommand extends string = DefaultFlipCommand>
  extends EventTarget
  implements FlipController<TCommand>
{
  readonly #source: SensorSource;
  readonly #recognizer: GestureRecognizer;
  readonly #mode: NavigationMode;
  readonly #isHeadless: boolean;
  readonly #navigator: DomNavigator | null;
  readonly #dispatchDomEvents: boolean;
  readonly #globalDomTarget: EventTarget | null;
  readonly #watchdogTimeoutMs: number;
  readonly #haptics: boolean;
  readonly #pauseOnHidden: boolean;
  readonly #tiltScroll: boolean;
  readonly #clutchMode: ClutchMode;
  readonly #wakeLockEnabled: boolean;
  readonly #wakeLockTimeoutMs: number;
  readonly #bindings: Record<DiscreteGestureType, TCommand | null>;
  readonly #hasExplicitFlipUp: boolean;
  readonly #signal: AbortSignal | undefined;

  #status: ControllerStatus = 'idle';
  #clutched = false;
  #handedness: Handedness = 'unknown';
  #targetCount = 0;
  #wasDegradedGyro = false;
  #receivedSensorSample = false;
  #watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  #wakeLockSentinel: WakeLockSentinelLike | null = null;
  #wakeLockRequesting = false;
  #wakeLockGeneration = 0;
  #wakeLockTimer: ReturnType<typeof setTimeout> | null = null;
  #lastReportedEffectiveVel = -1;
  #lastAutoScrollAt = -Infinity;
  #autoPaused = false;
  #visibilityListenerAttached = false;
  #focusInListenerAttached = false;
  #abortListenerAttached = false;

  readonly #onVisibilityChange = (): void => {
    if (typeof document === 'undefined') {
      return;
    }
    const isHidden = document.visibilityState === 'hidden' || document.hidden === true;
    if (isHidden) {
      this.#releaseWakeLock();
      if (this.#status === 'active' || this.#status === 'degraded') {
        this.pause();
        this.#autoPaused = true;
      }
    } else if (document.visibilityState === 'visible' && !document.hidden) {
      if (this.#autoPaused && this.#status === 'paused') {
        this.#autoPaused = false;
        this.resume();
      }
    }
  };

  readonly #onFocusIn = (event: Event): void => {
    if (!this.#navigator || this.#status === 'destroyed') {
      return;
    }
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const candidate = path[0] ?? event.target;
    if (
      !candidate ||
      typeof candidate !== 'object' ||
      (candidate as Node).nodeType !== 1 ||
      typeof this.#navigator.syncToElement !== 'function'
    ) {
      return;
    }
    const el = candidate as HTMLElement;
    const previous = this.#navigator.getCurrent();
    if (previous?.element === el) {
      return;
    }
    const synced = this.#navigator.syncToElement(el);
    if (synced && synced.element !== previous?.element) {
      this.#emitTargetChange(previous, synced);
      this.#emitStateChange();
    }
  };

  readonly #onAbort = (): void => {
    this.destroy();
  };

  constructor(options?: FlipItOptions<TCommand>) {
    super();

    this.#source = options?.source ?? createBrowserSensorSource({ clutch: options?.clutch });
    this.#recognizer = createGestureRecognizer(options?.gestures, {
      onAutoRecalibrate: (timestamp) => this.#emitRecalibrate('auto', timestamp),
    });
    this.#mode = options?.navigator?.mode ?? 'cycle';
    this.#isHeadless = this.#mode === 'headless';
    this.#signal = options?.signal;

    const initiallyAborted = this.#signal?.aborted ?? false;
    this.#navigator =
      this.#isHeadless || initiallyAborted ? null : createDomNavigator(options?.navigator);
    this.#dispatchDomEvents = (options?.dispatchDomEvents ?? true) && !this.#isHeadless;
    this.#globalDomTarget =
      options?.eventTarget ??
      (this.#dispatchDomEvents
        ? (this.#navigator?.getRoot() ?? (typeof document !== 'undefined' ? document : null))
        : null);

    this.#watchdogTimeoutMs = options?.watchdogTimeoutMs ?? DEFAULT_WATCHDOG_TIMEOUT_MS;
    this.#haptics = options?.haptics ?? true;
    this.#pauseOnHidden = options?.pauseOnHidden ?? true;
    this.#tiltScroll = options?.navigator?.tiltScroll ?? false;
    this.#clutchMode = options?.clutch?.mode ?? 'optional';

    const wakeLockOpt = options?.wakeLock;
    if (wakeLockOpt === false) {
      this.#wakeLockEnabled = false;
      this.#wakeLockTimeoutMs = 0;
    } else if (wakeLockOpt === undefined || wakeLockOpt === true) {
      this.#wakeLockEnabled = true;
      this.#wakeLockTimeoutMs = DEFAULT_WAKE_LOCK_TIMEOUT_MS;
    } else {
      const rawTimeout = wakeLockOpt.timeoutMs ?? DEFAULT_WAKE_LOCK_TIMEOUT_MS;
      const timeoutMs = Number.isFinite(rawTimeout) ? Math.max(0, rawTimeout) : 0;
      this.#wakeLockTimeoutMs = timeoutMs;
      this.#wakeLockEnabled = (wakeLockOpt.enabled ?? true) && timeoutMs > 0;
    }

    const userBindings = options?.bindings;
    this.#hasExplicitFlipUp =
      userBindings !== undefined &&
      Object.hasOwn(userBindings, 'flip-up') &&
      userBindings['flip-up'] !== undefined;

    this.#bindings = {
      'flip-right': this.#pickBinding('flip-right', userBindings),
      'flip-left': this.#pickBinding('flip-left', userBindings),
      'flip-down': this.#pickBinding('flip-down', userBindings),
      'double-back-tap': this.#pickBinding('double-back-tap', userBindings),
      'flip-up': this.#pickBinding('flip-up', userBindings),
      'back-tap': this.#pickBinding('back-tap', userBindings),
    };

    if (initiallyAborted) {
      this.#status = 'destroyed';
      return;
    }

    if (this.#signal) {
      this.#signal.addEventListener('abort', this.#onAbort, { once: true });
      this.#abortListenerAttached = true;
    }

    if (this.#pauseOnHidden && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.#onVisibilityChange);
      this.#visibilityListenerAttached = true;
    }

    if (this.#navigator && typeof document !== 'undefined') {
      document.addEventListener('focusin', this.#onFocusIn);
      this.#focusInListenerAttached = true;
    }
  }

  #pickBinding(
    gesture: DiscreteGestureType,
    userBindings: Partial<Record<DiscreteGestureType, TCommand | null>> | undefined,
  ): TCommand | null {
    if (
      userBindings !== undefined &&
      Object.hasOwn(userBindings, gesture) &&
      userBindings[gesture] !== undefined
    ) {
      return userBindings[gesture] ?? null;
    }
    return DEFAULT_BINDINGS[gesture] as TCommand | null;
  }

  async requestPermission(): Promise<FlipResult<'granted'>> {
    if (this.#source.requestPermission) {
      return this.#source.requestPermission();
    }
    return { ok: true, value: 'granted' };
  }

  async start(): Promise<FlipResult<void>> {
    if (this.#status === 'destroyed') {
      return {
        ok: false,
        error: { code: 'POLICY_BLOCKED', message: 'Controller has been destroyed' },
      };
    }
    if (this.#status === 'active' || this.#status === 'degraded') {
      return { ok: true, value: undefined };
    }

    this.#clearWatchdog();
    this.#autoPaused = false;
    this.#receivedSensorSample = false;
    this.#lastAutoScrollAt = -Infinity;
    this.#wasDegradedGyro = false;
    this.#recognizer.reset();

    if (this.#navigator) {
      this.#targetCount = this.#navigator.refresh().length;
    }

    const result = this.#startSensorSource();
    if (!result.ok) {
      return result;
    }

    return result;
  }

  stop(): void {
    if (this.#status === 'destroyed') {
      return;
    }

    this.#clearWatchdog();
    this.#releaseWakeLock();
    this.#autoPaused = false;
    this.#source.stop();
    this.#recognizer.reset();
    this.#wasDegradedGyro = false;
    this.#clutched = false;
    this.#lastAutoScrollAt = -Infinity;

    if (this.#status !== 'idle') {
      this.#status = 'idle';
      this.#emitStateChange();
    }
  }

  pause(): void {
    if (this.#status !== 'active' && this.#status !== 'degraded') {
      return;
    }

    this.#clearWatchdog();
    this.#releaseWakeLock();
    this.#autoPaused = false;
    this.#source.stop();
    this.#status = 'paused';
    this.#emitStateChange();
  }

  resume(): void {
    if (this.#status !== 'paused') {
      return;
    }

    this.#clearWatchdog();
    this.#autoPaused = false;
    this.#receivedSensorSample = false;
    this.#lastAutoScrollAt = -Infinity;
    this.#startSensorSource();
  }

  recalibrate(): void {
    this.#recognizer.recalibrate();
    this.#lastAutoScrollAt = -Infinity;
    this.#wasDegradedGyro = this.#recognizer.isDegradedGyro();
    this.#emitRecalibrate('manual', Date.now());
  }

  dispatch(command: TCommand): boolean {
    if (this.#status === 'destroyed') {
      return false;
    }
    return this.#executeCommand(command, null);
  }

  refreshTargets(): readonly FlipTarget[] {
    if (!this.#navigator || this.#status === 'destroyed') {
      return [];
    }

    const previous = this.#navigator.getCurrent();
    const previousCount = this.#targetCount;
    const targets = this.#navigator.refresh();
    const current = this.#navigator.getCurrent();
    this.#targetCount = targets.length;

    const targetChanged = previous?.element !== current?.element;
    if (targetChanged) {
      this.#emitTargetChange(previous, current);
    }
    if (targetChanged || previousCount !== this.#targetCount) {
      this.#emitStateChange();
    }

    return targets;
  }

  getState(): FlipState {
    const activeTarget = this.#navigator?.getCurrent() ?? null;
    return {
      status: this.#status,
      clutched: this.#clutched,
      handedness: this.#handedness,
      activeTarget,
      activeRegionId: activeTarget?.regionId ?? null,
      targetCount: this.#targetCount,
      degradedGyro: this.#recognizer.isDegradedGyro(),
      wakeLockActive: this.#wakeLockSentinel !== null,
      ambientNoise: this.#recognizer.getAmbientNoiseState?.() ?? {
        enabled: false,
        noiseDegPerSec: 0,
        effectiveFlipVelocityDegPerSec: 80,
        effectiveFlipMinAngleDeg: 10,
      },
    };
  }

  destroy(): void {
    if (this.#status === 'destroyed') {
      return;
    }

    this.#clearWatchdog();
    this.#releaseWakeLock(false);
    this.#autoPaused = false;
    this.#source.stop();

    if (this.#visibilityListenerAttached && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.#onVisibilityChange);
      this.#visibilityListenerAttached = false;
    }
    if (this.#focusInListenerAttached && typeof document !== 'undefined') {
      document.removeEventListener('focusin', this.#onFocusIn);
      this.#focusInListenerAttached = false;
    }
    if (this.#abortListenerAttached && this.#signal) {
      this.#signal.removeEventListener('abort', this.#onAbort);
      this.#abortListenerAttached = false;
    }

    this.#navigator?.destroy();
    this.#clutched = false;
    this.#targetCount = 0;
    this.#status = 'destroyed';
    this.#emitStateChange();
  }

  [Symbol.dispose](): void {
    this.destroy();
  }

  override addEventListener<K extends keyof FlipEventMap<TCommand>>(
    type: K,
    listener: FlipEventListener<FlipEventMap<TCommand>[K]> | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  override addEventListener(
    type: string,
    listener:
      | FlipEventListener<FlipEventMap<TCommand>[keyof FlipEventMap<TCommand>]>
      | EventListenerOrEventListenerObject
      | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, listener as EventListenerOrEventListenerObject | null, options);
  }

  override removeEventListener<K extends keyof FlipEventMap<TCommand>>(
    type: K,
    listener: FlipEventListener<FlipEventMap<TCommand>[K]> | null,
    options?: boolean | EventListenerOptions,
  ): void;
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  override removeEventListener(
    type: string,
    listener:
      | FlipEventListener<FlipEventMap<TCommand>[keyof FlipEventMap<TCommand>]>
      | EventListenerOrEventListenerObject
      | null,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, listener as EventListenerOrEventListenerObject | null, options);
  }

  #startSensorSource(): FlipResult<void> {
    this.#status = 'starting';
    const result = this.#source.start({
      onMotion: (sample) => this.#handleMotion(sample),
      onOrientation: (sample) => this.#handleOrientation(sample),
      onClutch: (sample) => this.#handleClutch(sample),
      onError: (error) => this.#handleSourceError(error),
    });

    if (!result.ok) {
      this.#clearWatchdog();
      this.#status = 'error';
      this.#emitStateChange();
      this.#emitError(result.error);
      return result;
    }

    if (this.#status === 'starting') {
      this.#status = this.#recognizer.isDegradedGyro() ? 'degraded' : 'active';
      this.#startWatchdogIfNeeded();
      this.#emitStateChange();
    }

    return result;
  }

  #startWatchdogIfNeeded(): void {
    this.#clearWatchdog();
    if (
      this.#receivedSensorSample ||
      this.#watchdogTimeoutMs <= 0 ||
      !Number.isFinite(this.#watchdogTimeoutMs)
    ) {
      return;
    }

    this.#watchdogTimer = setTimeout(() => {
      this.#watchdogTimer = null;
      if (
        this.#receivedSensorSample ||
        (this.#status !== 'active' && this.#status !== 'degraded')
      ) {
        return;
      }
      this.#clearWatchdog();
      this.#releaseWakeLock();
      this.#status = 'error';
      this.#triggerHaptic('error');
      this.#emitStateChange();
      this.#emitError({
        code: 'SENSOR_SILENT',
        message: 'No sensor events received within watchdog timeout',
      });
    }, this.#watchdogTimeoutMs);
  }

  #clearWatchdog(): void {
    if (this.#watchdogTimer !== null) {
      clearTimeout(this.#watchdogTimer);
      this.#watchdogTimer = null;
    }
  }

  #clearWakeLockTimer(): void {
    if (this.#wakeLockTimer !== null) {
      clearTimeout(this.#wakeLockTimer);
      this.#wakeLockTimer = null;
    }
  }

  #touchWakeLock(): void {
    if (!this.#wakeLockEnabled) {
      return;
    }
    if (this.#status !== 'active' && this.#status !== 'degraded' && this.#status !== 'starting') {
      return;
    }
    if (
      typeof document !== 'undefined' &&
      (document.visibilityState === 'hidden' || document.hidden === true)
    ) {
      return;
    }
    const nav =
      typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithWakeLock) : null;
    if (typeof nav?.wakeLock?.request !== 'function') {
      return;
    }

    this.#clearWakeLockTimer();
    this.#wakeLockTimer = setTimeout(() => {
      this.#wakeLockTimer = null;
      this.#releaseWakeLock();
    }, this.#wakeLockTimeoutMs);

    if (this.#wakeLockSentinel || this.#wakeLockRequesting) {
      return;
    }

    this.#wakeLockRequesting = true;
    const gen = this.#wakeLockGeneration;
    try {
      const pending = nav.wakeLock.request('screen');
      pending.then(
        (sentinel) => {
          this.#wakeLockRequesting = false;
          if (
            gen !== this.#wakeLockGeneration ||
            this.#wakeLockTimer === null ||
            (this.#status !== 'active' &&
              this.#status !== 'degraded' &&
              this.#status !== 'starting')
          ) {
            void sentinel.release().catch(() => {});
            return;
          }
          this.#wakeLockSentinel = sentinel;
          sentinel.addEventListener(
            'release',
            () => {
              if (this.#wakeLockSentinel === sentinel) {
                this.#wakeLockSentinel = null;
                this.#clearWakeLockTimer();
                if (this.#status !== 'destroyed') {
                  this.#emitStateChange();
                }
              }
            },
            { once: true },
          );
          this.#emitStateChange();
        },
        () => {
          this.#wakeLockRequesting = false;
        },
      );
    } catch {
      this.#wakeLockRequesting = false;
    }
  }

  #releaseWakeLock(emitChange = true): void {
    this.#wakeLockGeneration += 1;
    this.#clearWakeLockTimer();
    const sentinel = this.#wakeLockSentinel;
    if (!sentinel) {
      return;
    }
    this.#wakeLockSentinel = null;
    void sentinel.release().catch(() => {});
    if (emitChange && this.#status !== 'destroyed') {
      this.#emitStateChange();
    }
  }

  #markSensorSampleReceived(): void {
    if (!this.#receivedSensorSample) {
      this.#receivedSensorSample = true;
      this.#clearWatchdog();
    }
  }

  #handleMotion(sample: MotionSample): void {
    if (this.#status !== 'active' && this.#status !== 'degraded' && this.#status !== 'starting') {
      return;
    }

    this.#markSensorSampleReceived();
    const events = this.#recognizer.pushMotion(sample);
    const nowDegraded = this.#recognizer.isDegradedGyro();

    let stateChanged = false;
    if (!this.#wasDegradedGyro && nowDegraded) {
      this.#wasDegradedGyro = true;
      if (this.#status === 'active') {
        this.#status = 'degraded';
      }
      stateChanged = true;
    }

    const ambient = this.#recognizer.getAmbientNoiseState?.();
    if (ambient) {
      if (this.#lastReportedEffectiveVel < 0) {
        this.#lastReportedEffectiveVel = ambient.effectiveFlipVelocityDegPerSec;
      } else if (
        Math.abs(ambient.effectiveFlipVelocityDegPerSec - this.#lastReportedEffectiveVel) >= 5
      ) {
        this.#lastReportedEffectiveVel = ambient.effectiveFlipVelocityDegPerSec;
        stateChanged = true;
      }
    }

    if (stateChanged) {
      this.#emitStateChange();
    }

    this.#processRecognizedGestures(events);
  }

  #handleOrientation(sample: OrientationSample): void {
    if (this.#status !== 'active' && this.#status !== 'degraded' && this.#status !== 'starting') {
      return;
    }

    this.#markSensorSampleReceived();
    const events = this.#recognizer.pushOrientation(sample);
    this.#processRecognizedGestures(events);
  }

  #handleClutch(sample: ClutchSample): void {
    if (this.#status !== 'active' && this.#status !== 'degraded' && this.#status !== 'starting') {
      return;
    }

    const prevClutched = this.#clutched;
    this.#clutched = sample.active;
    this.#handedness = sample.handedness;
    this.#recognizer.setClutched(sample.active);
    if (!prevClutched && sample.active) {
      this.#touchWakeLock();
      this.#emitRecalibrate('clutch', sample.timestamp);
    }
    this.#emitStateChange();
  }

  #handleSourceError(error: FlipError): void {
    if (this.#status === 'destroyed' || this.#status === 'idle') {
      return;
    }

    this.#clearWatchdog();
    this.#releaseWakeLock();
    this.#status = 'error';
    this.#triggerHaptic('error');
    this.#emitStateChange();
    this.#emitError(error);
  }

  #processRecognizedGestures(events: readonly FlipGestureEvent[]): void {
    for (const event of events) {
      if (
        this.#status === 'destroyed' ||
        this.#status === 'paused' ||
        this.#status === 'idle' ||
        this.#status === 'error'
      ) {
        break;
      }
      if (this.#clutchMode === 'required' && !this.#clutched) {
        continue;
      }

      if (event.kind === 'discrete') {
        this.#touchWakeLock();
      }

      const allowed = this.#dispatchGlobalEvent('flip-gesture', event, true);
      if (!allowed) {
        continue;
      }

      if (event.kind === 'discrete') {
        const command = this.#resolveCommand(event.type);
        if (command !== null) {
          this.#executeCommand(command, event);
        }
      } else {
        this.#handleTilt(event);
      }
    }
  }

  #resolveCommand(gesture: DiscreteGestureType): TCommand | null {
    if (gesture === 'flip-up' && !this.#hasExplicitFlipUp) {
      const resolved = this.#navigator?.hasDismissibleLayer() ? 'dismiss' : 'next-region';
      return resolved as TCommand;
    }
    return this.#bindings[gesture] ?? null;
  }

  #executeCommand(command: TCommand, sourceGesture: FlipGestureEvent | null): boolean {
    this.#touchWakeLock();
    const previous = this.#navigator?.getCurrent() ?? null;
    const beforeLayer = this.#navigator?.getActiveLayer() ?? null;
    const commandDetail: FlipCommandDetail<TCommand> = {
      command,
      sourceGesture,
      target: previous,
    };

    const allowed = this.#dispatchTargetedEvent('flip-command', commandDetail, previous, true);
    if (!allowed) {
      return false;
    }

    switch (command) {
      case 'next':
        this.#navigator?.step(1);
        this.#triggerHaptic('step');
        break;
      case 'prev':
        this.#navigator?.step(-1);
        this.#triggerHaptic('step');
        break;
      case 'next-region':
        this.#navigator?.stepRegion(1);
        this.#triggerHaptic('step');
        break;
      case 'prev-region':
        this.#navigator?.stepRegion(-1);
        this.#triggerHaptic('step');
        break;
      case 'scroll-up':
        this.#navigator?.scroll('up');
        break;
      case 'scroll-down':
        this.#navigator?.scroll('down');
        break;
      case 'recalibrate':
        this.recalibrate();
        break;
      case 'dismiss':
        this.#navigator?.dismissCurrent();
        this.#triggerHaptic('step');
        break;
      case 'activate':
        if (previous) {
          const activateDetail: FlipActivateDetail<TCommand> = {
            target: previous,
            command,
            sourceGesture,
          };
          const activateAllowed = this.#dispatchTargetedEvent(
            'flip-activate',
            activateDetail,
            previous,
            true,
          );
          if (activateAllowed) {
            this.#navigator?.activateCurrent();
            this.#triggerHaptic('activate');
          }
        }
        break;
      default:
        break;
    }

    let countChanged = false;
    if (command === 'dismiss' && this.#navigator) {
      const nextCount = this.#navigator.refresh().length;
      if (nextCount !== this.#targetCount) {
        this.#targetCount = nextCount;
        countChanged = true;
      }
    } else if (command === 'activate' && this.#navigator) {
      const afterLayer = this.#navigator.getActiveLayer();
      if (afterLayer !== beforeLayer) {
        const nextCount = this.#navigator.refresh().length;
        if (nextCount !== this.#targetCount) {
          this.#targetCount = nextCount;
          countChanged = true;
        }
      }
    }

    const current = this.#navigator?.getCurrent() ?? null;
    const targetChanged = previous?.element !== current?.element;
    if (targetChanged) {
      this.#emitTargetChange(previous, current);
    }
    if (targetChanged || countChanged) {
      this.#emitStateChange();
    }

    return true;
  }

  #handleTilt(event: TiltGestureEvent): void {
    if (this.#clutchMode === 'required' && !this.#clutched) {
      return;
    }

    if (this.#mode === 'spatial') {
      if (event.tiltX !== 0 || event.tiltY !== 0) {
        const previous = this.#navigator?.getCurrent() ?? null;
        const current = this.#navigator?.snapToTilt(event.tiltX, event.tiltY) ?? null;
        if (previous?.element !== current?.element) {
          this.#touchWakeLock();
          this.#emitTargetChange(previous, current);
          this.#emitStateChange();
        }
      }
      return;
    }

    if (this.#mode === 'cycle') {
      if (!this.#tiltScroll || this.#navigator?.hasDismissibleLayer()) {
        return;
      }
      if (
        Math.abs(event.tiltY) >= TILT_SCROLL_THRESHOLD &&
        event.timestamp - this.#lastAutoScrollAt >= TILT_SCROLL_INTERVAL_MS
      ) {
        this.#lastAutoScrollAt = event.timestamp;
        this.#touchWakeLock();
        this.#navigator?.scroll(event.tiltY > 0 ? 'down' : 'up');
      }
    }
  }

  #triggerHaptic(pattern: 'step' | 'activate' | 'error'): void {
    if (this.#haptics) {
      triggerHaptic(pattern);
    }
  }

  #emitTargetChange(previous: FlipTarget | null, current: FlipTarget | null): void {
    const detail: FlipTargetChangeDetail = { previous, current };
    this.#dispatchTargetedEvent('flip-targetchange', detail, current, false);
  }

  #emitStateChange(): void {
    this.#dispatchGlobalEvent('flip-statechange', this.getState(), false);
  }

  #emitRecalibrate(reason: RecalibrateReason, timestamp: number): void {
    this.#dispatchGlobalEvent('flip-recalibrate', { reason, timestamp }, false);
  }

  #emitError(error: FlipError): void {
    this.#dispatchGlobalEvent('flip-error', error, false);
  }

  #dispatchGlobalEvent<T>(type: string, detail: T, cancelable: boolean): boolean {
    const controllerAllowed = this.dispatchEvent(new CustomEvent(type, { detail, cancelable }));
    let domAllowed = true;
    if (this.#dispatchDomEvents && this.#globalDomTarget && this.#globalDomTarget !== this) {
      domAllowed = this.#globalDomTarget.dispatchEvent(
        new CustomEvent(type, { detail, cancelable }),
      );
    }
    return controllerAllowed && domAllowed;
  }

  #dispatchTargetedEvent<T>(
    type: string,
    detail: T,
    activeTarget: FlipTarget | null,
    cancelable: boolean,
  ): boolean {
    let domAllowed = true;
    if (this.#dispatchDomEvents) {
      const localTarget =
        activeTarget?.element ??
        this.#navigator?.getActiveLayer() ??
        this.#navigator?.getRoot() ??
        this.#globalDomTarget;
      if (localTarget && localTarget !== this) {
        domAllowed = localTarget.dispatchEvent(
          new CustomEvent(type, {
            detail,
            bubbles: true,
            composed: true,
            cancelable,
          }),
        );
      }
    }
    const ctrlEvent = new CustomEvent(type, { detail, cancelable });
    if (!domAllowed && cancelable) {
      ctrlEvent.preventDefault();
    }
    const controllerAllowed = this.dispatchEvent(ctrlEvent);
    return domAllowed && controllerAllowed;
  }
}

export function createFlipIt<TCommand extends string = DefaultFlipCommand>(
  options?: FlipItOptions<TCommand>,
): FlipController<TCommand> {
  return new FlipItController<TCommand>(options);
}
