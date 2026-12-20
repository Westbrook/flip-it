import type {
  DefaultFlipCommand,
  FlipController,
  FlipItOptions,
  FlipResult,
  FlipState,
} from './types.js';

class StubFlipController<TCommand extends string = DefaultFlipCommand>
  extends EventTarget
  implements FlipController<TCommand>
{
  async requestPermission(): Promise<FlipResult<'granted'>> {
    return { ok: true, value: 'granted' };
  }
  async start(): Promise<FlipResult<void>> {
    return { ok: true, value: undefined };
  }
  stop(): void {}
  pause(): void {}
  resume(): void {}
  recalibrate(): void {}
  dispatch(_command: TCommand): boolean {
    return false;
  }
  refreshTargets() {
    return [];
  }
  getState(): FlipState {
    return {
      status: 'idle',
      clutched: false,
      handedness: 'unknown',
      activeTarget: null,
      activeRegionId: null,
      targetCount: 0,
      degradedGyro: false,
    };
  }
  destroy(): void {}
  [Symbol.dispose](): void {
    this.destroy();
  }
}

export function createFlipIt<TCommand extends string = DefaultFlipCommand>(
  _options?: FlipItOptions<TCommand>,
): FlipController<TCommand> {
  return new StubFlipController<TCommand>();
}
