import { InboxEventBus } from './inbox-events.js';

describe('InboxEventBus activity', () => {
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
