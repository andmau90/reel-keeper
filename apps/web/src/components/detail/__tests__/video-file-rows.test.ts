import type { ApiVideoFileInfo } from '@reelkeeper/shared';
import { videoFileRows } from '../video-file-rows';

const file: ApiVideoFileInfo = {
  path: 'Movie/Movie.mkv',
  fileName: 'Movie.mkv',
  sizeBytes: 5_368_709_120,
  modifiedAt: '2025-01-01T10:00:00.000Z',
  container: 'Matroska',
  analysis: 'complete',
  durationSeconds: 7385,
  bitrateKbps: 850,
  video: { codec: 'HEVC', width: 3840, height: 2160, frameRate: 23.976 },
  audioTracks: [
    { codec: 'E-AC-3', channels: 6, sampleRate: 48000, language: 'ita' },
    { codec: 'AAC', channels: 2, sampleRate: 48000, language: null },
  ],
  subtitleTracks: [],
};

const valueOf = (info: ApiVideoFileInfo, key: string) =>
  videoFileRows(info).find((row) => row.key === key)?.value;

describe('videoFileRows', () => {
  it('formats size, duration, bitrate and streams', () => {
    expect(valueOf(file, 'size')).toBe('5.00 GB');
    expect(valueOf(file, 'duration')).toBe('2:03:05');
    expect(valueOf(file, 'bitrate')).toBe('850 kb/s');
    expect(valueOf({ ...file, bitrateKbps: 12_345 }, 'bitrate')).toBe(
      '12.3 Mb/s',
    );
    expect(valueOf(file, 'resolution')).toBe('3840×2160');
    expect(valueOf(file, 'frameRate')).toBe('23.976 fps');
    expect(valueOf(file, 'audio')).toBe('E-AC-3 5.1 ita, AAC stereo');
    expect(valueOf(file, 'subtitles')).toBe('—');
    expect(valueOf(file, 'analysis')).toBeUndefined();
  });

  it('shows unknown values and why details are missing', () => {
    const rows = videoFileRows({
      ...file,
      analysis: 'unsupported_container',
      durationSeconds: null,
      bitrateKbps: null,
      video: null,
      audioTracks: [],
    });
    expect(rows.find((row) => row.key === 'duration')?.value).toBe('—');
    expect(rows.find((row) => row.key === 'codec')?.value).toBe('—');
    expect(rows.find((row) => row.key === 'analysis')?.value).toContain(
      'non disponibili',
    );
  });
});
