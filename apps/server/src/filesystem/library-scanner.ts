/**
 * Read-only library scanner. Lists loose videos and video folders (up to 8
 * levels deep) plus every occupied path for collision checks. It never
 * follows symlinks and skips system, trash and sample directories.
 */
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
/** Extensions treated as library videos (sample/trailer clips are filtered separately). */
const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.avi',
  '.mov',
  '.wmv',
  '.m4v',
  '.mpg',
  '.mpeg',
  '.ts',
  '.m2ts',
  '.webm',
  '.flv',
  '.ogv',
  '.3gp',
]);

/** Synology metadata and recycle folders; overridable via REELKEEPER_SYSTEM_DIRECTORIES. */
const DEFAULT_SYSTEM_DIRECTORIES = ['@eaDir', '#recycle'];

/** Returns directory basenames excluded from all library scans. */
export function systemDirectoryNames(
  environment: NodeJS.ProcessEnv = process.env,
): Set<string> {
  const configured = environment.REELKEEPER_SYSTEM_DIRECTORIES;
  const names =
    configured === undefined
      ? DEFAULT_SYSTEM_DIRECTORIES
      : configured.split(',').map((name) => name.trim());
  if (
    names.some(
      (name) => !name || name === '.' || name === '..' || /[\\/\0]/.test(name),
    )
  ) {
    throw new Error(
      'REELKEEPER_SYSTEM_DIRECTORIES must contain comma-separated directory names.',
    );
  }
  return new Set(
    // The app's own trash is always excluded, whatever the configuration says.
    ['.reelkeeper-trash', ...names].map((name) =>
      name.toLocaleLowerCase('en-US'),
    ),
  );
}

/**
 * Describes a loose video file and its filename-linked companions.
 */
export interface ScannedLooseFile {
  /** Entry kind used by the pure placement planner. */
  kind: 'loose_file';
  /** Video path relative to the library root. */
  sourcePath: string;
  /** NFO/subtitle sidecars linked by the video filename. */
  companions: string[];
}

/**
 * Describes an existing flat movie folder.
 */
export interface ScannedMovieFolder {
  /** Entry kind used by the pure placement planner. */
  kind: 'existing_folder';
  /** Folder path relative to the library root. */
  folderPath: string;
  /** Video paths directly inside the folder. */
  videoPaths: string[];
  /** Linked sidecars and folder-level poster/fanart images. */
  companions: string[];
}

/**
 * Contains a bounded scan's entries and occupied paths.
 */
export interface LibraryScanResult {
  /** Loose videos and folders containing at least one video. */
  entries: Array<ScannedLooseFile | ScannedMovieFolder>;
  /** Existing root entries and their direct children, relative to the root. */
  existingPaths: string[];
}

/**
 * Scans the root, movie/show folders, and direct season subfolders.
 *
 * Symbolic links are recorded as occupied paths but are not followed or
 * returned as files, preventing the scanner from traversing outside the root.
 *
 * @param libraryRoot Absolute path to the configured movie-library root.
 * @returns Sorted movie entries and paths used for collision checks.
 * @throws If the root or any directory being scanned cannot be read.
 */
export async function scanLibrary(
  libraryRoot: string,
): Promise<LibraryScanResult> {
  const root = await realpath(libraryRoot);
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory()) {
    throw new Error('The configured movie-library root is not a directory.');
  }

  const rootEntries = await readdir(root, { withFileTypes: true });
  rootEntries.sort((left, right) => left.name.localeCompare(right.name));
  const systemDirectories = systemDirectoryNames();

  const entries: Array<ScannedLooseFile | ScannedMovieFolder> = [];
  const existingPaths: string[] = [];

  // Dirent type checks come from readdir without following links, so symlinks
  // match neither isFile() nor isDirectory(): they are recorded as occupied
  // paths but never scanned.
  for (const rootEntry of rootEntries) {
    existingPaths.push(rootEntry.name);

    if (
      rootEntry.isDirectory() &&
      (isExtrasDirectory(rootEntry.name) ||
        systemDirectories.has(rootEntry.name.toLocaleLowerCase('en-US')))
    ) {
      continue;
    }

    if (rootEntry.isFile()) {
      if (isVideoFile(rootEntry.name)) {
        entries.push({
          kind: 'loose_file',
          sourcePath: rootEntry.name,
          companions: findLinkedCompanions(
            rootEntries
              .filter((entry) => entry.isFile())
              .map((entry) => entry.name),
            rootEntry.name,
          ),
        });
      }
      continue;
    }

    if (!rootEntry.isDirectory()) {
      continue;
    }

    await scanFolder(rootEntry.name, 1);
  }

  // Depth is capped at 8 as a guard against pathological trees.
  async function scanFolder(folderPath: string, depth: number): Promise<void> {
    const folderEntries = await readdir(join(root, folderPath), {
      withFileTypes: true,
    });
    folderEntries.sort((left, right) => left.name.localeCompare(right.name));
    const childPaths = folderEntries.map(
      (entry) => `${folderPath}/${entry.name}`,
    );
    existingPaths.push(...childPaths);

    const videoNames = folderEntries
      .filter((entry) => entry.isFile() && isVideoFile(entry.name))
      .map((entry) => entry.name);
    const fileNames = folderEntries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
    const companions = fileNames.filter(
      (name) =>
        isFolderArtwork(name) ||
        videoNames.some((videoName) => isLinkedCompanion(name, videoName)),
    );

    if (videoNames.length > 0)
      entries.push({
        kind: 'existing_folder',
        folderPath,
        videoPaths: videoNames.map((name) => `${folderPath}/${name}`),
        companions: companions.map((name) => `${folderPath}/${name}`),
      });
    if (depth < 8) {
      for (const entry of folderEntries) {
        if (
          entry.isDirectory() &&
          !isExtrasDirectory(entry.name) &&
          !systemDirectories.has(entry.name.toLocaleLowerCase('en-US'))
        )
          await scanFolder(`${folderPath}/${entry.name}`, depth + 1);
      }
    }
  }

  entries.sort((left, right) =>
    entryPath(left).localeCompare(entryPath(right)),
  );
  existingPaths.sort((left, right) => left.localeCompare(right));

  return {
    entries,
    existingPaths: [...new Set(existingPaths)],
  };
}

/** True for known video extensions, excluding sample/trailer clips. */
function isVideoFile(filename: string): boolean {
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  return VIDEO_EXTENSIONS.has(extension) && !isExtraVideo(filename);
}

/** Sample and trailer clips are never library items. */
function isExtraVideo(filename: string): boolean {
  return /(?:^|[\s._-])(?:sample|trailer)(?:[\s._-]|\.[^.]+$)/i.test(filename);
}

/** Sample folders are skipped entirely. */
function isExtrasDirectory(name: string): boolean {
  return /^samples?$/i.test(name);
}

/** Finds sibling files that belong to one video by filename. */
function findLinkedCompanions(
  filenames: string[],
  videoFilename: string,
): string[] {
  return filenames.filter(
    (filename) =>
      filename !== videoFilename && isLinkedCompanion(filename, videoFilename),
  );
}

/**
 * Selects filename-linked companions for one video from a scanned entry.
 */
export function linkedCompanionsForVideo(
  companions: string[],
  videoPath: string,
): string[] {
  const videoFilename = videoPath.slice(videoPath.lastIndexOf('/') + 1);
  return companions.filter((path) =>
    isLinkedCompanion(path.slice(path.lastIndexOf('/') + 1), videoFilename),
  );
}

/**
 * A companion shares the video stem followed by a dot or a known artwork
 * suffix (-thumb, -poster, -fanart, -clearlogo); other videos never qualify.
 */
function isLinkedCompanion(filename: string, videoFilename: string): boolean {
  if (isVideoFile(filename)) return false;
  const videoStem = removeExtension(videoFilename).toLocaleLowerCase('en-US');
  return (
    (filename.toLocaleLowerCase('en-US').startsWith(`${videoStem}.`) ||
      filename.toLocaleLowerCase('en-US').startsWith(`${videoStem}-thumb.`) ||
      filename.toLocaleLowerCase('en-US').startsWith(`${videoStem}-poster.`) ||
      filename.toLocaleLowerCase('en-US').startsWith(`${videoStem}-fanart.`) ||
      filename
        .toLocaleLowerCase('en-US')
        .startsWith(`${videoStem}-clearlogo.`)) &&
    filename.toLocaleLowerCase('en-US') !==
      videoFilename.toLocaleLowerCase('en-US')
  );
}

/** Folder-level artwork (poster/fanart) belongs to the folder, not to one video. */
function isFolderArtwork(filename: string): boolean {
  return /^(?:poster|fanart)\.(?:jpe?g|png|webp)$/i.test(filename);
}

function removeExtension(filename: string): string {
  const extensionIndex = filename.lastIndexOf('.');
  return extensionIndex > 0 ? filename.slice(0, extensionIndex) : filename;
}

function entryPath(entry: ScannedLooseFile | ScannedMovieFolder): string {
  return entry.kind === 'loose_file' ? entry.sourcePath : entry.folderPath;
}
