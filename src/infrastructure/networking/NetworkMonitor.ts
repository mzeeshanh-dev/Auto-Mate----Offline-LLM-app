import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { Store, type ReadableStore } from '../../core/state/Store';

export interface NetworkState {
  /** Null until the first reading arrives. */
  readonly online: boolean | null;
  readonly metered: boolean;
  readonly type: string;
}

export interface NetworkStatusPort {
  readonly state: ReadableStore<NetworkState>;
  isOnline(): Promise<boolean>;
}

function fromNetInfo(s: NetInfoState): NetworkState {
  const online = s.isConnected === true && s.isInternetReachable !== false;
  const details = s.details as { isConnectionExpensive?: boolean } | null;
  return { online, metered: details?.isConnectionExpensive === true, type: String(s.type) };
}

/** Observes connectivity. Offline is a normal state for this app, not an error. */
export class NetworkMonitor implements NetworkStatusPort {
  private readonly store = new Store<NetworkState>({
    online: null,
    metered: false,
    type: 'unknown',
  });
  private unsubscribe: (() => void) | null = null;

  get state(): ReadableStore<NetworkState> {
    return this.store;
  }

  start(): void {
    if (this.unsubscribe) {
      return;
    }
    this.unsubscribe = NetInfo.addEventListener(s => this.store.set(fromNetInfo(s)));
    void NetInfo.fetch().then(s => this.store.set(fromNetInfo(s)));
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async isOnline(): Promise<boolean> {
    const s = fromNetInfo(await NetInfo.fetch());
    this.store.set(s);
    return s.online === true;
  }
}
