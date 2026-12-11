// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { useInboxEvents } from '../useInboxEvents';

class MockEventSource extends EventTarget {
  static instances: MockEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();

  constructor(public url: string) {
    super();
    MockEventSource.instances.push(this);
  }
}

const item: ApiInboxItem = {
  id: '54e6accf-93f0-4775-ac6d-2a840c79aa31',
  sourcePath: 'video.mkv',
  videoPath: 'video.mkv',
  status: 'queued',
  accepted: false,
  acceptedTmdbId: null,
  mediaType: 'movie',
  season: null,
  episode: null,
  parsedTitle: null,
  parsedYear: null,
  candidates: [],
  reviewReason: null,
  errorMessage: null,
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-01T10:00:00.000Z',
  lastSeenAt: '2025-01-01T10:00:00.000Z',
};

const emit = (stream: MockEventSource, type: string, data: unknown) => {
  act(() => {
    stream.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify(data) }),
    );
  });
};

describe('useInboxEvents', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('delivers validated snapshots and updates without reconnecting on rerender', () => {
    const options = {
      onSnapshot: vi.fn(),
      onItem: vi.fn(),
      onError: vi.fn(),
    };
    const { result, rerender, unmount } = renderHook(() =>
      useInboxEvents(options),
    );
    const stream = MockEventSource.instances[0]!;
    expect(stream.url).toBe('/api/events');
    expect(result.current.isConnected).toBe(false);

    emit(stream, 'inbox.snapshot', { items: [item] });
    expect(options.onSnapshot).toHaveBeenCalledWith([item]);
    expect(result.current.isConnected).toBe(true);
    emit(stream, 'inbox.updated', item);
    expect(options.onItem).toHaveBeenCalledWith(item);
    expect(options.onError).not.toHaveBeenCalled();
    rerender();
    expect(MockEventSource.instances).toHaveLength(1);
    unmount();
    expect(stream.close).toHaveBeenCalledOnce();
  });

  it('tracks connection activity and clears it on disconnect', () => {
    const options = {
      onSnapshot: vi.fn(),
      onItem: vi.fn(),
      onError: vi.fn(),
    };
    const { result } = renderHook(() => useInboxEvents(options));
    const stream = MockEventSource.instances[0]!;
    act(() => stream.onopen?.());
    const activity = {
      operations: [{ id: item.id, phase: 'saving', path: item.sourcePath }],
    };
    emit(stream, 'activity.updated', activity);
    expect(result.current.activity).toEqual(activity);
    act(() => stream.onerror?.());
    expect(result.current.isConnected).toBe(false);
    expect(result.current.activity).toEqual({ operations: [] });
  });

  it.each(['activity.updated', 'inbox.snapshot', 'inbox.updated'])(
    'reports malformed JSON and invalid schemas for %s',
    (type) => {
      const options = {
        onSnapshot: vi.fn(),
        onItem: vi.fn(),
        onError: vi.fn(),
      };
      const { result } = renderHook(() => useInboxEvents(options));
      const stream = MockEventSource.instances[0]!;
      act(() => stream.dispatchEvent(new MessageEvent(type, { data: '{' })));
      emit(stream, type, {});
      expect(options.onError).toHaveBeenCalledTimes(2);
      expect(options.onSnapshot).not.toHaveBeenCalled();
      expect(options.onItem).not.toHaveBeenCalled();
      expect(result.current.isConnected).toBe(false);
      expect(result.current.activity).toEqual({ operations: [] });
    },
  );

  it('closes the previous subscription when callbacks change', () => {
    const original = { onSnapshot: vi.fn(), onItem: vi.fn(), onError: vi.fn() };
    const { rerender } = renderHook((options) => useInboxEvents(options), {
      initialProps: original,
    });
    const previous = MockEventSource.instances[0]!;
    const next = { ...original, onItem: vi.fn() };
    rerender(next);
    expect(previous.close).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    emit(MockEventSource.instances[1]!, 'inbox.updated', item);
    expect(next.onItem).toHaveBeenCalledWith(item);
    expect(original.onItem).not.toHaveBeenCalled();
  });

  it('remains disconnected when EventSource is unavailable', () => {
    vi.stubGlobal('EventSource', undefined);
    const options = { onSnapshot: vi.fn(), onItem: vi.fn(), onError: vi.fn() };
    const { result, unmount } = renderHook(() => useInboxEvents(options));
    expect(result.current).toEqual({
      isConnected: false,
      activity: { operations: [] },
    });
    expect(options.onError).not.toHaveBeenCalled();
    unmount();
  });
});
