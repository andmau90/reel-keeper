import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probeVideoFile } from './video-probe.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

const save = async (name: string, content: Buffer) => {
  const directory = await mkdtemp(join(tmpdir(), 'reelkeeper-probe-'));
  directories.push(directory);
  const path = join(directory, name);
  await writeFile(path, content);
  return path;
};

const u32 = (value: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
};

const box = (type: string, ...payload: Buffer[]) => {
  const body = Buffer.concat(payload);
  return Buffer.concat([
    u32(body.length + 8),
    Buffer.from(type, 'latin1'),
    body,
  ]);
};

const mp4 = () => {
  const mvhd = box(
    'mvhd',
    Buffer.alloc(4),
    Buffer.alloc(8),
    u32(1000),
    u32(60_000),
    Buffer.alloc(80),
  );
  const track = (
    handler: string,
    format: string,
    sample: Buffer,
    frames: number,
  ) => {
    const tkhd = Buffer.alloc(84);
    tkhd.writeUInt32BE(1920 << 16, 76);
    tkhd.writeUInt32BE(1080 << 16, 80);
    const mdhd = Buffer.alloc(24);
    mdhd.writeUInt32BE(1000, 12);
    mdhd.writeUInt32BE(60_000, 16);
    const language = ((5 << 10) | (14 << 5) | 7) & 0x7fff;
    mdhd.writeUInt16BE(language, 20);
    const hdlr = Buffer.concat([
      Buffer.alloc(8),
      Buffer.from(handler, 'latin1'),
    ]);
    const stts = Buffer.concat([Buffer.alloc(4), u32(1), u32(frames), u32(1)]);
    const entry = Buffer.concat([
      u32(sample.length + 8),
      Buffer.from(format, 'latin1'),
      sample,
    ]);
    const stsd = Buffer.concat([Buffer.alloc(4), u32(1), entry]);
    return box(
      'trak',
      box('tkhd', tkhd),
      box(
        'mdia',
        box('mdhd', mdhd),
        box('hdlr', hdlr),
        box('minf', box('stbl', box('stsd', stsd), box('stts', stts))),
      ),
    );
  };
  const audioSample = Buffer.alloc(28);
  audioSample.writeUInt16BE(6, 16);
  audioSample.writeUInt32BE(48_000 * 0x10000, 24);
  return Buffer.concat([
    box('ftyp', Buffer.from('isom', 'latin1'), Buffer.alloc(4)),
    box(
      'moov',
      mvhd,
      track('vide', 'avc1', Buffer.alloc(8), 1440),
      track('soun', 'mp4a', audioSample, 2880),
    ),
    box('mdat', Buffer.alloc(1_000_000)),
  ]);
};

const element = (id: number[], payload: Buffer) =>
  Buffer.concat([
    Buffer.from(id),
    Buffer.from([0x80 | payload.length]),
    payload,
  ]);

const bigElement = (id: number[], payload: Buffer) =>
  Buffer.concat([
    Buffer.from(id),
    Buffer.from([0x40 | (payload.length >> 8), payload.length & 0xff]),
    payload,
  ]);

const uint = (value: number) => Buffer.from([value]);
const text = (value: string) => Buffer.from(value, 'latin1');
const float64 = (value: number) => {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleBE(value);
  return buffer;
};

const mkv = () => {
  const ebml = element(
    [0x1a, 0x45, 0xdf, 0xa3],
    element([0x42, 0x82], text('matroska')),
  );
  const info = bigElement(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([
      element([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])),
      element([0x44, 0x89], float64(120_000)),
    ]),
  );
  const videoTrack = element(
    [0xae],
    Buffer.concat([
      element([0x83], uint(1)),
      element([0x86], text('V_MPEGH/ISO/HEVC')),
      element([0x23, 0xe3, 0x83], Buffer.from([0x02, 0x62, 0x5a, 0x00])),
      element(
        [0xe0],
        Buffer.concat([
          element([0xb0], Buffer.from([0x0f, 0x00])),
          element([0xba], Buffer.from([0x08, 0x70])),
        ]),
      ),
    ]),
  );
  const audioTrack = element(
    [0xae],
    Buffer.concat([
      element([0x83], uint(2)),
      element([0x86], text('A_EAC3')),
      element([0x22, 0xb5, 0x9c], text('ita')),
      element(
        [0xe1],
        Buffer.concat([
          element([0x9f], uint(6)),
          element([0xb5], float64(48_000)),
        ]),
      ),
    ]),
  );
  const subtitleTrack = element(
    [0xae],
    Buffer.concat([
      element([0x83], uint(17)),
      element([0x86], text('S_TEXT/UTF8')),
      element([0x22, 0xb5, 0x9c], text('eng')),
    ]),
  );
  const tracks = bigElement(
    [0x16, 0x54, 0xae, 0x6b],
    Buffer.concat([videoTrack, audioTrack, subtitleTrack]),
  );
  const cluster = Buffer.concat([
    Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x84]),
    Buffer.alloc(4),
  ]);
  const body = Buffer.concat([info, tracks, cluster, Buffer.alloc(2_000_000)]);
  return Buffer.concat([
    ebml,
    Buffer.from([
      0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    ]),
    body,
  ]);
};

describe('probeVideoFile', () => {
  it('reads MP4 duration, bitrate and stream details', async () => {
    const path = await save('episode.mp4', mp4());
    const info = await probeVideoFile(path, 'Show/episode.mp4');
    expect(info).toMatchObject({
      fileName: 'episode.mp4',
      container: 'MP4',
      analysis: 'complete',
      durationSeconds: 60,
      video: { codec: 'H.264', width: 1920, height: 1080, frameRate: 24 },
      audioTracks: [
        { codec: 'AAC', channels: 6, sampleRate: 48_000, language: 'eng' },
      ],
    });
    expect(info.bitrateKbps).toBeGreaterThan(100);
  });

  it('reads Matroska streams without unknown-size segment failures', async () => {
    const path = await save('movie.mkv', mkv());
    const info = await probeVideoFile(path, 'Movie/movie.mkv');
    expect(info).toMatchObject({
      container: 'Matroska',
      analysis: 'complete',
      durationSeconds: 120,
      video: { codec: 'HEVC', width: 3840, height: 2160, frameRate: 25 },
      audioTracks: [
        { codec: 'E-AC-3', channels: 6, sampleRate: 48_000, language: 'ita' },
      ],
      subtitleTracks: [{ codec: 'SubRip', language: 'eng' }],
    });
    expect(info.bitrateKbps).toBe(
      Math.round((info.sizeBytes * 8) / 120 / 1000),
    );
  });

  it('reports unsupported containers with file-level data only', async () => {
    const path = await save('clip.avi', Buffer.from('RIFF0000AVI '));
    const info = await probeVideoFile(path, 'clip.avi');
    expect(info).toMatchObject({
      container: 'AVI',
      analysis: 'unsupported_container',
      durationSeconds: null,
      bitrateKbps: null,
      video: null,
    });
  });

  it('flags truncated supported containers as unreadable', async () => {
    const path = await save('bad.mkv', Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    expect((await probeVideoFile(path, 'bad.mkv')).analysis).toBe('unreadable');
  });
});
