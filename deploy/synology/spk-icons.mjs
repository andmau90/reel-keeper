/**
 * Dependency-free PNG renderer for the package icon (supersampled vector
 * shapes encoded with zlib), so the build needs no image tooling.
 */
import { Buffer } from 'node:buffer';
import { crc32, deflateSync } from 'node:zlib';

function chunk(kind, data) {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

const mix = (from, to, amount) =>
  from.map((value, index) => value + (to[index] - value) * amount);
const clamp01 = (value) => Math.min(1, Math.max(0, value));

const HOLE_RADIUS = 8.5;
const HOLES = [0, 1, 2, 3, 4, 5].map((index) => {
  const angle = ((index * 60 - 90) * Math.PI) / 180;
  return [64 + 22 * Math.cos(angle), 62 + 22 * Math.sin(angle)];
});
const CHECK = [
  [88, 98.5],
  [94, 105],
  [105, 91],
];

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function insideRoundedSquare(x, y) {
  const radius = 28;
  const cx = Math.min(Math.max(x, radius), 128 - radius);
  const cy = Math.min(Math.max(y, radius), 128 - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

const background = (x, y) =>
  mix([106, 75, 255], [27, 19, 70], clamp01((x + y) / 256));

/** Color of one point of the 128x128 design, or null outside the icon. */
function sample(x, y) {
  if (!insideRoundedSquare(x, y)) return null;
  let color = background(x, y);
  const reelDistance = Math.hypot(x - 64, y - 62);
  if (reelDistance <= 38) {
    color = mix([255, 219, 122], [255, 154, 60], clamp01((y - 24) / 76));
    const hole =
      HOLES.some(([hx, hy]) => Math.hypot(x - hx, y - hy) <= HOLE_RADIUS) ||
      reelDistance <= 3.5;
    if (hole) color = [58, 42, 140];
    else if (reelDistance >= 5.75 && reelDistance <= 8.25) {
      color = [224, 123, 31];
    }
  }
  const badgeDistance = Math.hypot(x - 96, y - 98);
  if (badgeDistance <= 20) {
    color = badgeDistance <= 16.5 ? [24, 194, 156] : [255, 255, 255];
    if (
      distanceToSegment(x, y, CHECK[0], CHECK[1]) <= 2.25 ||
      distanceToSegment(x, y, CHECK[1], CHECK[2]) <= 2.25
    ) {
      color = [255, 255, 255];
    }
  }
  return color;
}

/**
 * Renders the ReelKeeper package icon as an antialiased RGBA PNG.
 * The design matches `apps/web/public/reelkeeper.svg`.
 *
 * @param {number} size Width and height in pixels.
 * @returns {Buffer} PNG data.
 */
export function renderIcon(size) {
  const samples = size >= 64 ? 3 : 5;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let covered = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const color = sample(
            ((x + (sx + 0.5) / samples) * 128) / size,
            ((y + (sy + 0.5) / samples) * 128) / size,
          );
          if (!color) continue;
          red += color[0];
          green += color[1];
          blue += color[2];
          covered += 1;
        }
      }
      const total = samples * samples;
      const offset = 1 + x * 4;
      if (covered) {
        row[offset] = Math.round(red / covered);
        row[offset + 1] = Math.round(green / covered);
        row[offset + 2] = Math.round(blue / covered);
        row[offset + 3] = Math.round((covered / total) * 255);
      }
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
