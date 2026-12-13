// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { useVideoFileInfo } from '../useVideoFileInfo';

const info = (path: string) => ({
  path,
  fileName: path,
  sizeBytes: 10,
  modifiedAt: '2025-01-01T10:00:00.000Z',
  container: 'MKV',
  analysis: 'unsupported_container',
  durationSeconds: null,
  bitrateKbps: null,
  video: null,
  audioTracks: [],
  subtitleTracks: [],
});

describe('useVideoFileInfo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads details and follows the requested path', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(
          String(input),
          'http://localhost',
        ).searchParams.get('videoPath');
        return Response.json(info(path ?? ''));
      }),
    );
    const { result, rerender } = renderHook(
      ({ path }) => useVideoFileInfo(path),
      { initialProps: { path: 'a.mkv' } },
    );
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.file?.path).toBe('a.mkv'));
    rerender({ path: 'b.mkv' });
    expect(result.current.file).toBeNull();
    await waitFor(() => expect(result.current.file?.path).toBe('b.mkv'));
  });

  it('exposes request failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: 'The video is no longer present.' },
          { status: 404 },
        ),
      ),
    );
    const { result } = renderHook(() => useVideoFileInfo('gone.mkv'));
    await waitFor(() =>
      expect(result.current.error).toBe('The video is no longer present.'),
    );
    expect(result.current.file).toBeNull();
  });
});
