import { InboxEventBus } from './inbox-events.js';

describe('InboxEventBus activity', () => {
  it('serializes library operations and releases the lock after a failure', async () => {
    const events = new InboxEventBus();
    const order: string[] = [];
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const first = events.withLibraryLock(async () => {
      order.push('first');
      await gate;
    });
    const second = events.withLibraryLock(async () => {
      order.push('second');
      throw new Error('Failure');
    });
    const third = events.withLibraryLock(async () => {
      order.push('third');
    });
    await Promise.resolve();
    expect(order).toEqual(['first']);
    const failure = expect(second).rejects.toThrow('Failure');
    unblock();
    await first;
    await failure;
    await third;
    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('keeps concurrent work visible until each operation finishes', () => {
    const events = new InboxEventBus();
    const listener = vi.fn();
    const unsubscribe = events.subscribeActivity(listener);
    const first = events.beginActivity('analyzing', 'First.mkv');
    const second = events.beginActivity('saving', 'Second.mkv');
    first.update('organizing');
    expect(events.getActivity().operations).toEqual([
      expect.objectContaining({ phase: 'organizing', path: 'First.mkv' }),
      expect.objectContaining({ phase: 'saving', path: 'Second.mkv' }),
    ]);
    first.finish();
    expect(events.getActivity().operations).toEqual([
      expect.objectContaining({ phase: 'saving', path: 'Second.mkv' }),
    ]);
    second.finish();
    expect(events.getActivity()).toEqual({ operations: [] });
    expect(listener).toHaveBeenLastCalledWith({ operations: [] });
    unsubscribe();
    events.beginActivity('analyzing', 'Third.mkv');
    expect(listener).toHaveBeenCalledTimes(5);
  });
});
