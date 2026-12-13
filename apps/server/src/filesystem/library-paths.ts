/**
 * Safe resolution of library-relative paths: every segment is checked with
 * lstat so symlinks are never followed and paths cannot leave the library root.
 */
import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Resolves a library-relative path without following symlinks in any segment. */
export async function resolveSafeLibraryPath(
  libraryRoot: string,
  path: string,
): Promise<string> {
  const parts = path.split('/');
  if (
    !parts.length ||
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[\\:]/.test(part) ||
        part.includes('\0'),
    )
  ) {
    throw new Error(`Invalid relative library path: ${path}`);
  }
  const root = await realpath(libraryRoot);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = resolve(current, part);
    try {
      const info = await lstat(current);
      if (
        info.isSymbolicLink() ||
        (index < parts.length - 1 && !info.isDirectory())
      ) {
        throw new Error(`Unsafe library path: ${path}`);
      }
    } catch (error) {
      // A missing segment is fine (destination not created yet); the rest of the
      // path is resolved lexically under the real root.
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return resolve(root, ...parts);
      }
      throw error;
    }
  }
  return current;
}
