/**
 * Minimal deterministic tar/gzip writer used by build-spk.mjs (no external
 * tools, so packaging works on Windows). Output is reproducible: fixed
 * root ownership, caller-supplied mtime, no gzip timestamp, and PAX headers for
 * names over 100 bytes.
 */
import { Buffer } from 'node:buffer';
import { lstat, readdir, readFile, readlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

// Tar stores data in 512-byte blocks.
const BLOCK = 512;

/** Fixed-width, NUL-padded text field. */
function field(value, length) {
  const buffer = Buffer.alloc(length);
  buffer.write(value, 'utf8');
  return buffer;
}

/** Zero-padded octal number field, as tar headers require. */
function octal(value, length) {
  return field(value.toString(8).padStart(length - 1, '0'), length);
}

/** Builds one 512-byte ustar header; the checksum is computed with its own field as spaces. */
function header({ name, mode, size, mtime, type, linkname = '' }) {
  const buffer = Buffer.alloc(BLOCK);
  field(name.slice(0, 100), 100).copy(buffer, 0);
  octal(mode, 8).copy(buffer, 100);
  octal(0, 8).copy(buffer, 108);
  octal(0, 8).copy(buffer, 116);
  octal(size, 12).copy(buffer, 124);
  octal(mtime, 12).copy(buffer, 136);
  buffer.fill(0x20, 148, 156);
  buffer.write(type, 156, 'latin1');
  field(linkname.slice(0, 100), 100).copy(buffer, 157);
  buffer.write('ustar\0', 257, 'latin1');
  buffer.write('00', 263, 'latin1');
  field('root', 32).copy(buffer, 265);
  field('root', 32).copy(buffer, 297);
  const sum = buffer.reduce((total, byte) => total + byte, 0);
  buffer.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return buffer;
}

/** Pads data with zeros up to a block boundary. */
function padded(data) {
  const remainder = data.length % BLOCK;
  return remainder
    ? Buffer.concat([data, Buffer.alloc(BLOCK - remainder)])
    : data;
}

/** PAX extended record "<len> key=value\n"; the length counts its own digits. */
function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (Buffer.byteLength(`${length}${body}`) !== length) {
    length = Buffer.byteLength(`${length}${body}`);
  }
  return `${length}${body}`;
}

/**
 * Serializes entries into a POSIX tar archive with deterministic ownership.
 *
 * @param {Array<{name: string, type: 'file' | 'dir' | 'symlink', mode: number, data?: Buffer, linkname?: string}>} entries Archive entries; names use forward slashes.
 * @param {number} mtime Modification time in seconds since the epoch.
 * @returns {Buffer} The tar archive.
 */
export function createTar(entries, mtime) {
  const chunks = [];
  for (const entry of entries) {
    const name = entry.type === 'dir' ? `${entry.name}/` : entry.name;
    const data =
      entry.type === 'file' ? (entry.data ?? Buffer.alloc(0)) : Buffer.alloc(0);
    const linkname = entry.linkname ?? '';
    const extended = [];
    if (Buffer.byteLength(name) > 100) extended.push(paxRecord('path', name));
    if (Buffer.byteLength(linkname) > 100) {
      extended.push(paxRecord('linkpath', linkname));
    }
    if (extended.length) {
      const body = Buffer.from(extended.join(''), 'utf8');
      chunks.push(
        header({
          name: `PaxHeaders/${name.replaceAll('/', '_')}`.slice(0, 100),
          mode: 0o644,
          size: body.length,
          mtime,
          type: 'x',
        }),
        padded(body),
      );
    }
    chunks.push(
      header({
        name,
        mode: entry.mode,
        size: data.length,
        mtime,
        type: { file: '0', dir: '5', symlink: '2' }[entry.type],
        linkname,
      }),
      padded(data),
    );
  }
  chunks.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(chunks);
}

/**
 * Compresses a tar archive without embedding a timestamp.
 *
 * @param {Buffer} tar Uncompressed archive.
 * @returns {Buffer} Gzip data.
 */
export function gzipTar(tar) {
  const data = gzipSync(tar, { level: 9 });
  data.writeUInt32LE(0, 4);
  return data;
}

/**
 * Reads a directory tree into archive entries, preserving symbolic links and
 * Windows junctions as relative links that stay inside the tree.
 *
 * @param {string} base Directory to archive.
 * @param {string} prefix Archive path prefix; empty for the tree root.
 * @param {(path: string) => boolean} include Returns false to omit a relative path.
 * @param {(path: string) => number} fileMode Returns the file mode for a relative path.
 * @returns {Promise<Array>} Entries sorted by path.
 */
export async function readTree(base, prefix, include, fileMode) {
  const root = resolve(base);
  const entries = [];
  async function visit(directory) {
    const items = await readdir(directory, { withFileTypes: true });
    items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const full = join(directory, item.name);
      const rel = relative(root, full).split(sep).join('/');
      if (!include(rel)) continue;
      const name = prefix ? `${prefix}/${rel}` : rel;
      if (item.isSymbolicLink()) {
        const target = await readlink(full);
        const resolved = isAbsolute(target)
          ? target.replace(/^\\\\\?\\/, '')
          : resolve(dirname(full), target);
        const inside = relative(root, resolved);
        if (
          inside === '..' ||
          inside.startsWith(`..${sep}`) ||
          isAbsolute(inside)
        ) {
          throw new Error(`Link escapes the package tree: ${rel}`);
        }
        entries.push({
          name,
          type: 'symlink',
          mode: 0o777,
          linkname:
            relative(dirname(full), resolved).split(sep).join('/') || '.',
        });
      } else if (item.isDirectory()) {
        entries.push({ name, type: 'dir', mode: 0o755 });
        await visit(full);
      } else if ((await lstat(full)).isFile()) {
        entries.push({
          name,
          type: 'file',
          mode: fileMode(rel),
          data: await readFile(full),
        });
      }
    }
  }
  await visit(root);
  return entries;
}
