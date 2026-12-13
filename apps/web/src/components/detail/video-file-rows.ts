import type { ApiVideoFileInfo } from '@reelkeeper/shared';
import { formatDate } from '../../utils/formatters';

/** One displayable row of video file details. */
export interface VideoFileRow {
  /** Stable identifier, used to match rows between two files when diffing. */
  key: string;
  label: string;
  value: string;
}

/** Placeholder for values the file does not provide. */
const UNKNOWN = '—';

/** Formats bytes with binary units (1 KB = 1024 B). */
const formatSize = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(2)} ${units[unit]}`;
};

/** Formats seconds as `m:ss` or `h:mm:ss`. */
const formatRuntime = (seconds: number): string => {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(rest)}`
    : `${minutes}:${two(rest)}`;
};

const formatBitrate = (kbps: number): string =>
  kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${kbps} kb/s`;

const formatChannels = (channels: number): string =>
  ({ 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' })[channels] ??
  `${channels} canali`;

/** Explanation shown when file analysis was incomplete; `null` when complete. */
const analysisNote: Record<ApiVideoFileInfo['analysis'], string | null> = {
  complete: null,
  unsupported_container: 'Dettagli tecnici non disponibili per questo formato',
  unreadable: 'Impossibile leggere i dettagli tecnici del file',
};

/** Describes a video file as ordered label/value rows for display and diffing. */
export const videoFileRows = (file: ApiVideoFileInfo): VideoFileRow[] => {
  const video = file.video;
  const rows: VideoFileRow[] = [
    { key: 'size', label: 'Dimensione', value: formatSize(file.sizeBytes) },
    {
      key: 'container',
      label: 'Contenitore',
      value: file.container ?? UNKNOWN,
    },
    {
      key: 'duration',
      label: 'Durata',
      value:
        file.durationSeconds === null
          ? UNKNOWN
          : formatRuntime(file.durationSeconds),
    },
    {
      key: 'bitrate',
      label: 'Bitrate',
      value:
        file.bitrateKbps === null ? UNKNOWN : formatBitrate(file.bitrateKbps),
    },
    { key: 'codec', label: 'Codec video', value: video?.codec ?? UNKNOWN },
    {
      key: 'resolution',
      label: 'Risoluzione',
      value:
        video?.width && video.height
          ? `${video.width}×${video.height}`
          : UNKNOWN,
    },
    {
      key: 'frameRate',
      label: 'Frame rate',
      value: video?.frameRate ? `${video.frameRate} fps` : UNKNOWN,
    },
    {
      key: 'audio',
      label: 'Audio',
      value: file.audioTracks.length
        ? file.audioTracks
            .map((track) =>
              [
                track.codec,
                track.channels ? formatChannels(track.channels) : null,
                track.language,
              ]
                .filter(Boolean)
                .join(' '),
            )
            .join(', ')
        : UNKNOWN,
    },
    {
      key: 'subtitles',
      label: 'Sottotitoli',
      value: file.subtitleTracks.length
        ? file.subtitleTracks
            .map((track) =>
              [track.language, track.codec].filter(Boolean).join(' '),
            )
            .join(', ')
        : UNKNOWN,
    },
    {
      key: 'modified',
      label: 'Modificato',
      value: formatDate(file.modifiedAt),
    },
  ];
  const note = analysisNote[file.analysis];
  if (note) rows.push({ key: 'analysis', label: 'Analisi', value: note });
  return rows;
};
