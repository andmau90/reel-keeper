/**
 * In-process event hub: inbox change fan-out for SSE clients, the registry of
 * in-progress operations, and the per-library mutex shared by watcher and routes.
 */
import type { InboxItem } from './filesystem/library-watcher.js';
import { randomUUID } from 'node:crypto';
import type { ActivityPhase, ApiActivity } from '@reelkeeper/shared';

type InboxListener = (item: InboxItem) => void;

/**
 * In-process event hub for persisting watcher updates to SSE clients.
 */
export class InboxEventBus {
  private readonly listeners = new Set<InboxListener>();
  private readonly activityListeners = new Set<
    (activity: ApiActivity) => void
  >();
  private readonly operations = new Map<
    string,
    ApiActivity['operations'][number]
  >();
  private libraryWork: Promise<void> = Promise.resolve();

  /**
   * Runs work exclusively: calls are chained FIFO, so watcher processing and user
   * actions on the same library never interleave. The lock is released even if
   * work throws. It is not reentrant; nested calls would deadlock.
   */
  async withLibraryLock<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.libraryWork;
    let release!: () => void;
    this.libraryWork = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** Returns a snapshot of the operations currently in progress. */
  getActivity(): ApiActivity {
    return { operations: [...this.operations.values()] };
  }

  /** Registers a listener called with the full activity list on every change; returns an unsubscribe function. */
  subscribeActivity(listener: (activity: ApiActivity) => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  /**
   * Registers an in-progress operation and notifies listeners. The returned
   * handle updates its phase or finishes it; both are no-ops once finished.
   */
  beginActivity(phase: ActivityPhase, path: string) {
    const id = randomUUID();
    const publish = () => {
      for (const listener of this.activityListeners) {
        listener(this.getActivity());
      }
    };
    this.operations.set(id, { id, phase, path });
    publish();
    return {
      update: (nextPhase: ActivityPhase) => {
        if (this.operations.has(id)) {
          this.operations.set(id, { id, phase: nextPhase, path });
          publish();
        }
      },
      finish: () => {
        if (this.operations.delete(id)) {
          publish();
        }
      },
    };
  }

  /**
   * Registers a listener for inbox changes.
   *
   * @param listener Callback invoked with the full updated inbox item.
   * @returns A function that removes the listener.
   */
  subscribe(listener: InboxListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Publishes an updated inbox item to connected subscribers.
   *
   * @param item Current persisted inbox state.
   */
  publish(item: InboxItem): void {
    for (const listener of this.listeners) {
      listener(item);
    }
  }
}
