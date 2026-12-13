/**
 * Attachment upload into an existing library folder. The body is the raw file
 * (application/octet-stream), streamed to a temporary file and published without
 * ever replacing an existing file.
 */
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, lstat, unlink } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  ApiErrorResponseSchema,
  ApiLibraryUploadResponseSchema,
} from '@reelkeeper/shared';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import type { InboxEventBus } from './inbox-events.js';

/** Largest accepted attachment. */
export const UPLOAD_MAX_BYTES = 512 * 1024 * 1024;

const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.m4v',
  '.avi',
  '.mov',
  '.wmv',
  '.ts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.webm',
  '.flv',
  '.iso',
]);

/** Options needed by the upload route. */
export interface UploadRouteOptions {
  libraryRoot?: string;
  inboxEvents?: InboxEventBus;
}

class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: 'destination_exists',
  ) {
    super(message);
  }
}

const isValidName = (name: string): boolean =>
  name.length > 0 &&
  name.length <= 200 &&
  name !== '.' &&
  name !== '..' &&
  !name.startsWith('.') &&
  !/[\\/:*?"<>|]/.test(name) &&
  ![...name].some((char) => char.charCodeAt(0) < 32) &&
  !/[. ]$/.test(name) &&
  !VIDEO_EXTENSIONS.has(extname(name).toLowerCase());

const sizeLimit = (limit: number) => {
  let received = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      callback(
        received > limit
          ? new UploadError('The file is too large to upload.', 413)
          : null,
        chunk,
      );
    },
  });
};

/** Registers `POST /api/library/upload`. */
export function registerUploadRoutes(
  server: FastifyInstance,
  options: UploadRouteOptions,
): void {
  server.addContentTypeParser(
    'application/octet-stream',
    (_request, payload, done) => done(null, payload),
  );

  server.post<{ Querystring: { videoPath?: string; name?: string } }>(
    '/api/library/upload',
    async (request, reply) => {
      const { libraryRoot } = options;
      const fail = (
        status: number,
        error: string,
        code?: 'destination_exists',
      ) =>
        reply.code(status).send(ApiErrorResponseSchema.parse({ error, code }));
      if (!libraryRoot) {
        return fail(503, 'Library upload is not configured.');
      }
      const { videoPath, name } = request.query;
      if (!videoPath || !name || !isValidName(name)) {
        return fail(400, 'A video path and a valid file name are required.');
      }
      const declared = Number(request.headers['content-length']);
      if (Number.isFinite(declared) && declared > UPLOAD_MAX_BYTES) {
        return fail(413, 'The file is too large to upload.');
      }
      const folderPath = dirname(videoPath).replaceAll('\\', '/');
      if (folderPath === '.') {
        return fail(
          409,
          'Files can only be attached to videos inside a folder.',
        );
      }

      const upload = async () => {
        const folder = await resolveSafeLibraryPath(libraryRoot, folderPath);
        const video = await resolveSafeLibraryPath(libraryRoot, videoPath);
        const [folderInfo, videoInfo] = await Promise.all([
          lstat(folder),
          lstat(video),
        ]).catch(() => {
          throw new UploadError('The video is no longer in the library.', 404);
        });
        if (!folderInfo.isDirectory() || !videoInfo.isFile()) {
          throw new UploadError('The video is no longer in the library.', 404);
        }
        const destination = resolve(folder, name);
        if (dirname(destination) !== folder || basename(destination) !== name) {
          throw new UploadError('Invalid file name.', 400);
        }
        const exists = await lstat(destination).then(
          () => true,
          () => false,
        );
        if (exists) {
          throw new UploadError(
            'A file with this name already exists in the folder.',
            409,
            'destination_exists',
          );
        }

        const temporary = resolve(folder, `.reelkeeper-upload-${randomUUID()}`);
        try {
          await pipeline(
            request.body as NodeJS.ReadableStream,
            sizeLimit(UPLOAD_MAX_BYTES),
            createWriteStream(temporary, { flags: 'wx' }),
          );
          // link() refuses to replace, so a concurrent file is never overwritten.
          await link(temporary, destination).catch((error: unknown) => {
            if (
              error instanceof Error &&
              'code' in error &&
              error.code === 'EEXIST'
            ) {
              throw new UploadError(
                'A file with this name already exists in the folder.',
                409,
                'destination_exists',
              );
            }
            throw error;
          });
        } finally {
          await unlink(temporary).catch(() => undefined);
        }
        return `${folderPath}/${name}`;
      };

      try {
        const path = await (options.inboxEvents
          ? options.inboxEvents.withLibraryLock(upload)
          : upload());
        return ApiLibraryUploadResponseSchema.parse({ path });
      } catch (error) {
        if (error instanceof UploadError) {
          return fail(error.status, error.message, error.code);
        }
        throw error;
      }
    },
  );
}
