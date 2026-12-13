// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { ApiReplacementPreview } from '@reelkeeper/shared';
import { useReplacementChoice } from '../useReplacementChoice';

const side = {
  videoPath: 'a.mkv',
  title: null,
  year: null,
  plot: null,
  posterUrl: null,
  linkedFiles: ['a.mkv'],
  file: {
    path: 'a.mkv',
    fileName: 'a.mkv',
    sizeBytes: 1,
    modifiedAt: '2025-01-01T10:00:00.000Z',
    container: 'MKV',
    analysis: 'unsupported_container' as const,
    durationSeconds: null,
    bitrateKbps: null,
    video: null,
    audioTracks: [],
    subtitleTracks: [],
  },
};
const preview: ApiReplacementPreview = {
  mediaType: 'movie',
  existing: side,
  incoming: side,
};

describe('useReplacementChoice', () => {
  it('resolves with the chosen side and clears the comparison', async () => {
    const { result } = renderHook(() => useReplacementChoice());
    let choice: Promise<string> | undefined;
    act(() => {
      choice = result.current.choose(preview);
    });
    expect(result.current.preview).toBe(preview);
    act(() => result.current.respond('replace'));
    await expect(choice).resolves.toBe('replace');
    expect(result.current.preview).toBeNull();
  });

  it('cancels a pending choice on unmount and refuses concurrent requests', async () => {
    const { result, unmount } = renderHook(() => useReplacementChoice());
    let first: Promise<string> | undefined;
    act(() => {
      first = result.current.choose(preview);
    });
    await expect(result.current.choose(preview)).resolves.toBe('cancel');
    unmount();
    await expect(first).resolves.toBe('cancel');
  });
});
