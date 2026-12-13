// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { ApiVideoSelectionPreview } from '@reelkeeper/shared';
import { useVideoSelectionChoice } from '../useVideoSelectionChoice';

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
const preview: ApiVideoSelectionPreview = {
  folderPath: 'Movie',
  left: side,
  right: side,
};

describe('useVideoSelectionChoice', () => {
  it('resolves with the chosen action and clears the comparison', async () => {
    const { result } = renderHook(() => useVideoSelectionChoice());
    let choice: Promise<string> | undefined;
    act(() => {
      choice = result.current.choose(preview);
    });
    expect(result.current.preview).toBe(preview);
    act(() => result.current.respond('split'));
    await expect(choice).resolves.toBe('split');
    expect(result.current.preview).toBeNull();
  });

  it('cancels a pending choice on unmount and refuses concurrent requests', async () => {
    const { result, unmount } = renderHook(() => useVideoSelectionChoice());
    let first: Promise<string> | undefined;
    act(() => {
      first = result.current.choose(preview);
    });
    await expect(result.current.choose(preview)).resolves.toBe('cancel');
    unmount();
    await expect(first).resolves.toBe('cancel');
  });
});
