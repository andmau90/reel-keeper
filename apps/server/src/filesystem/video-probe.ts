/**
 * Dependency-free reader of technical video metadata. Parses just enough of the
 * MP4/QuickTime (ISO boxes) and Matroska/WebM (EBML) structures to report
 * duration, codecs and tracks. Only the header/metadata blocks are read (capped
 * at 32 MiB), never the whole file; failures degrade to an 'unreadable' result.
 */
import { open, lstat } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { ApiVideoFileInfo } from '@reelkeeper/shared';

/** The container-derived part of ApiVideoFileInfo. */
type TechnicalInfo = Pick<
  ApiVideoFileInfo,
  'container' | 'durationSeconds' | 'video' | 'audioTracks' | 'subtitleTracks'
>;

/** Largest metadata block (MP4 moov, Matroska Info/Tracks) read into memory. */
const MAX_METADATA_BYTES = 32 * 1024 * 1024;

// Codec tables map MP4 sample-entry FourCCs and Matroska codec ids to display names;
// unknown identifiers are shown as-is.
const VIDEO_CODECS: Record<string, string> = {
  avc1: 'H.264',
  avc3: 'H.264',
  hvc1: 'HEVC',
  hev1: 'HEVC',
  av01: 'AV1',
  vp09: 'VP9',
  mp4v: 'MPEG-4',
  'V_MPEG4/ISO/AVC': 'H.264',
  'V_MPEGH/ISO/HEVC': 'HEVC',
  V_AV1: 'AV1',
  V_VP9: 'VP9',
  V_VP8: 'VP8',
  V_MPEG2: 'MPEG-2',
  V_MS_VFW_FOURCC: 'VFW',
};

const AUDIO_CODECS: Record<string, string> = {
  mp4a: 'AAC',
  'ac-3': 'AC-3',
  'ec-3': 'E-AC-3',
  opus: 'Opus',
  fLaC: 'FLAC',
  A_AAC: 'AAC',
  A_AC3: 'AC-3',
  A_EAC3: 'E-AC-3',
  A_DTS: 'DTS',
  A_TRUEHD: 'TrueHD',
  A_OPUS: 'Opus',
  A_VORBIS: 'Vorbis',
  A_FLAC: 'FLAC',
  'A_MPEG/L3': 'MP3',
  'A_MPEG/L2': 'MP2',
  A_PCM_INT_LIT: 'PCM',
};

const SUBTITLE_CODECS: Record<string, string> = {
  tx3g: 'Timed Text',
  wvtt: 'WebVTT',
  stpp: 'TTML',
  'S_TEXT/UTF8': 'SubRip',
  'S_TEXT/ASS': 'ASS',
  'S_TEXT/SSA': 'SSA',
  'S_TEXT/WEBVTT': 'WebVTT',
  'S_HDMV/PGS': 'PGS',
  S_VOBSUB: 'VobSub',
  S_DVBSUB: 'DVB',
};

const codecName = (
  table: Record<string, string>,
  raw: string | null,
): string | null => (raw ? (table[raw] ?? raw) : null);

/** Reads up to length bytes at position; the result is shorter near end of file. */
const readRange = async (
  handle: FileHandle,
  position: number,
  length: number,
): Promise<Buffer> => {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
};

/** Per-track facts gathered from an MP4 trak box. */
interface Mp4Track {
  type: string;
  width: number;
  height: number;
  timescale: number;
  duration: number;
  language: string | null;
  format: string | null;
  channels: number | null;
  sampleRate: number | null;
  samples: number;
}

/**
 * Iterates the sibling boxes in [start, end), handling 64-bit sizes and size 0
 * (extends to the end). A malformed size stops iteration instead of reading out of bounds.
 */
const forEachMp4Box = (
  buffer: Buffer,
  start: number,
  end: number,
  visit: (type: string, payloadStart: number, payloadEnd: number) => void,
): void => {
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) return;
    visit(type, offset + header, offset + size);
    offset += size;
  }
};

/** Decodes the packed ISO-639-2 language of an mdhd box; undetermined becomes null. */
const mp4Language = (packed: number): string | null => {
  if (packed === 0 || packed === 0x7fff) return null;
  const letters = [10, 5, 0].map((shift) =>
    String.fromCharCode(((packed >> shift) & 0x1f) + 0x60),
  );
  const code = letters.join('');
  return code === 'und' ? null : code;
};

/** Extracts dimensions, timescale, language, sample format and sample count (used for the frame rate) from a trak box. */
const parseMp4Track = (
  buffer: Buffer,
  start: number,
  end: number,
): Mp4Track => {
  const track: Mp4Track = {
    type: '',
    width: 0,
    height: 0,
    timescale: 0,
    duration: 0,
    language: null,
    format: null,
    channels: null,
    sampleRate: null,
    samples: 0,
  };
  forEachMp4Box(buffer, start, end, (type, from, to) => {
    if (type === 'tkhd') {
      const version = buffer[from] ?? 0;
      const sizeAt = from + (version === 1 ? 88 : 76);
      if (sizeAt + 8 <= to) {
        track.width = buffer.readUInt32BE(sizeAt) >>> 16;
        track.height = buffer.readUInt32BE(sizeAt + 4) >>> 16;
      }
    } else if (type === 'mdia') {
      forEachMp4Box(buffer, from, to, (child, childFrom, childTo) => {
        if (child === 'mdhd') {
          const version = buffer[childFrom] ?? 0;
          const base = childFrom + (version === 1 ? 20 : 12);
          track.timescale = buffer.readUInt32BE(base);
          track.duration =
            version === 1
              ? Number(buffer.readBigUInt64BE(base + 4))
              : buffer.readUInt32BE(base + 4);
          track.language = mp4Language(
            buffer.readUInt16BE(base + (version === 1 ? 12 : 8)),
          );
        } else if (child === 'hdlr') {
          track.type = buffer.toString('latin1', childFrom + 8, childFrom + 12);
        } else if (child === 'minf') {
          forEachMp4Box(buffer, childFrom, childTo, (box, boxFrom, boxTo) => {
            if (box !== 'stbl') return;
            forEachMp4Box(buffer, boxFrom, boxTo, (table, from2, to2) => {
              if (table === 'stsd' && from2 + 16 <= to2) {
                const entry = from2 + 8;
                track.format = buffer.toString('latin1', entry + 4, entry + 8);
                if (track.type === 'soun' && entry + 36 <= to2) {
                  track.channels = buffer.readUInt16BE(entry + 24);
                  track.sampleRate = buffer.readUInt32BE(entry + 32) >>> 16;
                }
              } else if (table === 'stts') {
                const count = buffer.readUInt32BE(from2 + 4);
                for (let index = 0; index < count; index += 1) {
                  const at = from2 + 8 + index * 8;
                  if (at + 8 > to2) break;
                  track.samples += buffer.readUInt32BE(at);
                }
              }
            });
          });
        }
      });
    }
  });
  return track;
};

/** Walks top-level boxes to find moov and reads only that box; returns null if absent or oversized. */
const probeMp4 = async (
  handle: FileHandle,
  size: number,
  brand: string,
): Promise<TechnicalInfo | null> => {
  let offset = 0;
  while (offset + 8 <= size) {
    const header = await readRange(handle, offset, 16);
    if (header.length < 8) return null;
    let boxSize = header.readUInt32BE(0);
    const type = header.toString('latin1', 4, 8);
    let headerSize = 8;
    if (boxSize === 1 && header.length >= 16) {
      boxSize = Number(header.readBigUInt64BE(8));
      headerSize = 16;
    } else if (boxSize === 0) {
      boxSize = size - offset;
    }
    if (boxSize < headerSize) return null;
    if (type === 'moov') {
      const length = boxSize - headerSize;
      if (length > MAX_METADATA_BYTES) return null;
      const moov = await readRange(handle, offset + headerSize, length);
      return describeMp4(moov, brand);
    }
    offset += boxSize;
  }
  return null;
};

/** Builds technical info from a moov box; the frame rate is samples divided by track duration. */
const describeMp4 = (moov: Buffer, brand: string): TechnicalInfo => {
  let durationSeconds: number | null = null;
  const tracks: Mp4Track[] = [];
  forEachMp4Box(moov, 0, moov.length, (type, from, to) => {
    if (type === 'mvhd') {
      const version = moov[from] ?? 0;
      const base = from + (version === 1 ? 20 : 12);
      const timescale = moov.readUInt32BE(base);
      const duration =
        version === 1
          ? Number(moov.readBigUInt64BE(base + 4))
          : moov.readUInt32BE(base + 4);
      if (timescale > 0) durationSeconds = duration / timescale;
    } else if (type === 'trak') {
      tracks.push(parseMp4Track(moov, from, to));
    }
  });
  const video = tracks.find((track) => track.type === 'vide');
  const frameRate =
    video && video.timescale > 0 && video.duration > 0
      ? video.samples / (video.duration / video.timescale)
      : null;
  return {
    container: brand === 'qt  ' ? 'QuickTime' : 'MP4',
    durationSeconds,
    video: video
      ? {
          codec: codecName(VIDEO_CODECS, video.format),
          width: video.width || null,
          height: video.height || null,
          frameRate:
            frameRate && Number.isFinite(frameRate)
              ? Math.round(frameRate * 1000) / 1000
              : null,
        }
      : null,
    audioTracks: tracks
      .filter((track) => track.type === 'soun')
      .map((track) => ({
        codec: codecName(AUDIO_CODECS, track.format),
        channels: track.channels || null,
        sampleRate: track.sampleRate || null,
        language: track.language,
      })),
    subtitleTracks: tracks
      .filter((track) => ['subt', 'sbtl', 'text'].includes(track.type))
      .map((track) => ({
        codec: codecName(SUBTITLE_CODECS, track.format),
        language: track.language,
      })),
  };
};

/** An EBML element's payload range within the buffer it was parsed from. */
interface EbmlElement {
  id: number;
  start: number;
  end: number;
}

/** Reads an EBML element id (the length marker bits are kept, ids are up to 4 bytes). */
const readEbmlId = (buffer: Buffer, offset: number) => {
  const first = buffer[offset];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23;
  if (length > 4 || offset + length > buffer.length) return null;
  let id = 0;
  for (let index = 0; index < length; index += 1)
    id = id * 256 + (buffer[offset + index] ?? 0);
  return { id, length };
};

/** Reads a variable-length EBML size; an all-ones value means unknown size (value null). */
const readEbmlSize = (buffer: Buffer, offset: number) => {
  const first = buffer[offset];
  if (first === undefined || first === 0) return null;
  const length = Math.clz32(first) - 23;
  if (length > 8 || offset + length > buffer.length) return null;
  let value = first & (0xff >> length);
  let unknown = value === 0xff >> length;
  for (let index = 1; index < length; index += 1) {
    const byte = buffer[offset + index] ?? 0;
    unknown &&= byte === 0xff;
    value = value * 256 + byte;
  }
  return { value: unknown ? null : value, length };
};

/** Lists the child elements in a range; unknown-size elements extend to the parent's end. */
const ebmlChildren = (
  buffer: Buffer,
  start: number,
  end: number,
): EbmlElement[] => {
  const elements: EbmlElement[] = [];
  let offset = start;
  while (offset < end) {
    const id = readEbmlId(buffer, offset);
    if (!id) break;
    const size = readEbmlSize(buffer, offset + id.length);
    if (!size) break;
    const payload = offset + id.length + size.length;
    const elementEnd =
      size.value === null ? end : Math.min(end, payload + size.value);
    elements.push({ id: id.id, start: payload, end: elementEnd });
    offset = elementEnd;
  }
  return elements;
};

const ebmlUint = (buffer: Buffer, element: EbmlElement): number => {
  let value = 0;
  for (let index = element.start; index < element.end; index += 1)
    value = value * 256 + (buffer[index] ?? 0);
  return value;
};

const ebmlFloat = (buffer: Buffer, element: EbmlElement): number | null => {
  const length = element.end - element.start;
  if (length === 4) return buffer.readFloatBE(element.start);
  if (length === 8) return buffer.readDoubleBE(element.start);
  return null;
};

const ebmlString = (buffer: Buffer, element: EbmlElement): string =>
  buffer.toString('utf8', element.start, element.end).replace(/\0+$/, '');

// EBML element ids of the Matroska elements this probe reads.
const MKV = {
  ebml: 0x1a45dfa3,
  docType: 0x4282,
  segment: 0x18538067,
  info: 0x1549a966,
  tracks: 0x1654ae6b,
  cluster: 0x1f43b675,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  trackEntry: 0xae,
  trackType: 0x83,
  codecId: 0x86,
  language: 0x22b59c,
  languageBcp47: 0x22b59d,
  defaultDuration: 0x23e383,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  audio: 0xe1,
  samplingFrequency: 0xb5,
  channels: 0x9f,
} as const;

/**
 * Reads the EBML header, then scans Segment children until Info and Tracks are
 * found, stopping at the first Cluster (media data) so large files are not read.
 * Duration is Info.Duration x TimecodeScale (default 1 ms) converted to seconds.
 */
const probeMatroska = async (
  handle: FileHandle,
  size: number,
): Promise<TechnicalInfo | null> => {
  const head = await readRange(handle, 0, 4096);
  const header = ebmlChildren(head, 0, head.length).find(
    (element) => element.id === MKV.ebml,
  );
  if (!header) return null;
  const docType = ebmlChildren(head, header.start, header.end).find(
    (element) => element.id === MKV.docType,
  );
  const container =
    docType && ebmlString(head, docType) === 'webm' ? 'WebM' : 'Matroska';
  const idLength = readEbmlId(head, header.end);
  const sizeInfo = idLength && readEbmlSize(head, header.end + idLength.length);
  if (!idLength || !sizeInfo || idLength.id !== MKV.segment) return null;

  let offset = header.end + idLength.length + sizeInfo.length;
  const segmentEnd =
    sizeInfo.value === null ? size : Math.min(size, offset + sizeInfo.value);
  let info: Buffer | null = null;
  let tracks: Buffer | null = null;
  while (offset < segmentEnd && !(info && tracks)) {
    const prefix = await readRange(handle, offset, 16);
    const id = readEbmlId(prefix, 0);
    const length = id && readEbmlSize(prefix, id.length);
    if (!id || !length || id.id === MKV.cluster) break;
    const payload = offset + id.length + length.length;
    const elementEnd =
      length.value === null ? segmentEnd : payload + length.value;
    if (id.id === MKV.info || id.id === MKV.tracks) {
      if (elementEnd - payload > MAX_METADATA_BYTES) return null;
      const block = await readRange(handle, payload, elementEnd - payload);
      if (id.id === MKV.info) info = block;
      else tracks = block;
    }
    offset = elementEnd;
  }
  if (!info && !tracks) return null;

  let durationSeconds: number | null = null;
  if (info) {
    const elements = ebmlChildren(info, 0, info.length);
    const scaleElement = elements.find((e) => e.id === MKV.timecodeScale);
    const durationElement = elements.find((e) => e.id === MKV.duration);
    const scale = scaleElement ? ebmlUint(info, scaleElement) : 1_000_000;
    const duration = durationElement ? ebmlFloat(info, durationElement) : null;
    if (duration !== null && scale > 0)
      durationSeconds = (duration * scale) / 1e9;
  }

  const result: TechnicalInfo = {
    container,
    durationSeconds,
    video: null,
    audioTracks: [],
    subtitleTracks: [],
  };
  if (tracks) {
    for (const entry of ebmlChildren(tracks, 0, tracks.length)) {
      if (entry.id !== MKV.trackEntry) continue;
      const fields = ebmlChildren(tracks, entry.start, entry.end);
      const field = (id: number) => fields.find((e) => e.id === id);
      const type = field(MKV.trackType);
      const codecElement = field(MKV.codecId);
      const codecId = codecElement ? ebmlString(tracks, codecElement) : null;
      const bcp47 = field(MKV.languageBcp47);
      const languageElement = field(MKV.language);
      const rawLanguage = bcp47
        ? ebmlString(tracks, bcp47)
        : languageElement
          ? ebmlString(tracks, languageElement)
          : null;
      const language =
        rawLanguage && rawLanguage !== 'und' ? rawLanguage : null;
      const kind = type ? ebmlUint(tracks, type) : 0;
      if (kind === 1 && !result.video) {
        const videoElement = field(MKV.video);
        const videoFields = videoElement
          ? ebmlChildren(tracks, videoElement.start, videoElement.end)
          : [];
        const dimension = (id: number) => {
          const element = videoFields.find((e) => e.id === id);
          return element ? ebmlUint(tracks, element) || null : null;
        };
        const frameDuration = field(MKV.defaultDuration);
        const nanoseconds = frameDuration ? ebmlUint(tracks, frameDuration) : 0;
        result.video = {
          codec: codecName(VIDEO_CODECS, codecId),
          width: dimension(MKV.pixelWidth),
          height: dimension(MKV.pixelHeight),
          frameRate:
            nanoseconds > 0
              ? Math.round((1e9 / nanoseconds) * 1000) / 1000
              : null,
        };
      } else if (kind === 2) {
        const audioElement = field(MKV.audio);
        const audioFields = audioElement
          ? ebmlChildren(tracks, audioElement.start, audioElement.end)
          : [];
        const channels = audioFields.find((e) => e.id === MKV.channels);
        const frequency = audioFields.find(
          (e) => e.id === MKV.samplingFrequency,
        );
        result.audioTracks.push({
          codec: codecName(AUDIO_CODECS, codecId),
          channels: channels ? ebmlUint(tracks, channels) || null : null,
          sampleRate: frequency ? ebmlFloat(tracks, frequency) : null,
          language,
        });
      } else if (kind === 17) {
        result.subtitleTracks.push({
          codec: codecName(SUBTITLE_CODECS, codecId),
          language,
        });
      }
    }
  }
  return result;
};

/**
 * Reads size and, for MP4/QuickTime and Matroska/WebM containers, duration,
 * bitrate and stream details of a regular video file without external tools.
 * Other containers report only file-level data with `unsupported_container`.
 *
 * @param absolutePath Absolute path of an already validated regular file.
 * @param path Library-relative path echoed in the result.
 */
export async function probeVideoFile(
  absolutePath: string,
  path: string,
): Promise<ApiVideoFileInfo> {
  const info = await lstat(absolutePath);
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error(`Not a regular video file: ${path}`);
  }
  const base = {
    path,
    fileName: basename(path),
    sizeBytes: info.size,
    modifiedAt: new Date(info.mtimeMs).toISOString(),
  };
  const extension = extname(path).slice(1).toLowerCase();
  const empty: TechnicalInfo = {
    container: extension ? extension.toUpperCase() : null,
    durationSeconds: null,
    video: null,
    audioTracks: [],
    subtitleTracks: [],
  };

  let technical: TechnicalInfo | null = null;
  let analysis: ApiVideoFileInfo['analysis'] = 'unsupported_container';
  const handle = await open(absolutePath, 'r');
  try {
    const head = await readRange(handle, 0, 12);
    const isMatroska = head.length >= 4 && head.readUInt32BE(0) === MKV.ebml;
    const isMp4 = head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp';
    if (isMatroska || isMp4) {
      try {
        technical = isMatroska
          ? await probeMatroska(handle, info.size)
          : await probeMp4(handle, info.size, head.toString('latin1', 8, 12));
        analysis = technical ? 'complete' : 'unreadable';
      } catch {
        analysis = 'unreadable';
      }
    }
  } finally {
    await handle.close();
  }

  const details = technical ?? empty;
  const bitrateKbps =
    details.durationSeconds && details.durationSeconds > 0
      ? Math.round((info.size * 8) / details.durationSeconds / 1000)
      : null;
  return { ...base, ...details, analysis, bitrateKbps };
}
