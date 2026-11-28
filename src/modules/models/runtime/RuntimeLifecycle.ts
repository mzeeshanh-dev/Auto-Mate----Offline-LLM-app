import { AppState, type AppStateStatus } from 'react-native';
import { logger } from '../../../core/logging/logger';
import type { InferenceEngine } from './types';

/**
 * Releases the model when the app has been in the background for a while and
 * is not generating. Memory-pressure unloads are handled by ModelManager.
 * The model is reloaded lazily on the next message.
 */
export class RuntimeLifecycle {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private subscription: { remove(): void } | null = null;

  constructor(
    private readonly engine: InferenceEngine,
    private readonly idleUnloadMs = 3 * 60 * 1000,
  ) {}

  start(): void {
    this.subscription = AppState.addEventListener('change', s => this.onChange(s));
  }

  stop(): void {
    this.subscription?.remove();
    this.subscription = null;
    this.clear();
  }

  onChange(status: AppStateStatus): void {
    if (status === 'active') {
      this.clear();
      return;
    }
    if (status === 'background' && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        const s = this.engine.state.getSnapshot();
        if (s.status === 'loaded') {
          logger.info('runtime.idle_unload');
          void this.engine.unload();
        }
      }, this.idleUnloadMs);
    }
  }

  private clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
