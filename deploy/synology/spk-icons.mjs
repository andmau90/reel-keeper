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

/**
 * Renders the ReelKeeper package icon as a PNG.
 *
 * @param {number} size Width and height in pixels.
 * @returns {Buffer} PNG data.
 */
export function renderIcon(size) {
  const dots = [
    [64, 64],
    [64, 49],
    [79, 64],
    [64, 79],
    [49, 64],
  ];
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const px = ((x + 0.5) * 128) / size;
      const py = ((y + 0.5) * 128) / size;
      const distance = Math.hypot(px - 64, py - 64);
      let color = [23, 35, 52, 255];
      if (px >= 19 && px <= 109 && py >= 26 && py <= 102) {
        color = [38, 57, 76, 255];
      }
      if (
        (distance >= 19.5 && distance <= 26.5) ||
        dots.some(([cx, cy]) => Math.hypot(px - cx, py - cy) < 4)
      ) {
        color = [241, 188, 98, 255];
      }
      Buffer.from(color).copy(row, 1 + x * 4);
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
