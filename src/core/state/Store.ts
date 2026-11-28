/**
 * Tiny observable store compatible with React's useSyncExternalStore.
 * Services own their state; UI subscribes. Keeps business logic out of components
 * without pulling in a state-management dependency.
 */
export interface ReadableStore<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

export class Store<T> implements ReadableStore<T> {
  private state: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.state = initial;
  }

  getSnapshot = (): T => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(next: T): void {
    if (Object.is(next, this.state)) {
      return;
    }
    this.state = next;
    this.listeners.forEach(l => l());
  }

  update(fn: (prev: T) => T): void {
    this.set(fn(this.state));
  }
}
