/**
 * Front server for separate movie and TV libraries. Each library keeps its own
 * Fastify app, database and executor; this server authenticates, then merges
 * list endpoints or routes each request to the owning library using
 * Fastify's in-process inject (no extra network hop).
 */
import { lstat } from 'node:fs/promises';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type HTTPMethods,
} from 'fastify';
import {
  ApiErrorResponseSchema,
  ApiHistoryResponseSchema,
  ApiInboxListResponseSchema,
  ApiLibraryResponseSchema,
  type ApiLibraryResponse,
} from '@reelkeeper/shared';
import { isAuthorized } from './access-control.js';
import type { SqliteDatabase } from './db/connection.js';
import { getInboxItem, listInboxItems } from './filesystem/library-watcher.js';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';
import { streamInboxEvents } from './history-routes.js';
import type { InboxEventBus } from './inbox-events.js';
import { toApiInboxItem } from './library-view.js';

/** One independently organized library: its Fastify app, database and root. */
export interface LibraryTarget {
  app: FastifyInstance;
  database: SqliteDatabase;
  libraryRoot: string;
  operationExecutor: Pick<OperationExecutor, 'listHistory'>;
}

/** Dependencies of the combined movie and TV server. */
export interface MultiLibraryOptions {
  logger?: boolean;
  accessPassword?: string;
  /** Event bus shared by both libraries. */
  inboxEvents: InboxEventBus;
  /** Movie library; also owns settings, restart and health. */
  primary: LibraryTarget;
  /** TV library. */
  secondary: LibraryTarget;
}

/** Response type of an in-process inject call. */
type Injected = Awaited<ReturnType<FastifyInstance['inject']>>;

// Marker appended to artwork URLs so the web app's follow-up request is routed
// to the TV library without ambiguity.
const SECONDARY_LIBRARY = 'tv';
// Hop-by-hop or length headers that must be recomputed when relaying a response.
const SKIPPED_HEADERS = new Set([
  'connection',
  'content-length',
  'keep-alive',
  'transfer-encoding',
]);

/**
 * Exposes two independent libraries (movies and TV series) through the single
 * API the web application already uses.
 *
 * Each library keeps its own database, watcher and operation executor, so
 * filesystem safety, undo and path rules are unchanged. Lists are merged;
 * requests that identify an item by id or a library path are routed to the
 * library that owns it, and ambiguous destructive requests are refused.
 */
export function createMultiLibraryServer(options: MultiLibraryOptions) {
  const { primary, secondary, inboxEvents, accessPassword } = options;
  const targets = [primary, secondary];
  const server = Fastify({ logger: options.logger ?? false });
  const eventStreams = new Set<import('node:http').ServerResponse>();

  // Authentication happens once here; the inner library apps are only reachable
  // through inject and never listen on a port.
  if (accessPassword) {
    server.addHook('onRequest', async (request, reply) => {
      if (request.url.split('?')[0] === '/api/health') return;
      if (!isAuthorized(request.headers.authorization, accessPassword)) {
        return reply
          .code(401)
          .header('WWW-Authenticate', 'Basic realm="ReelKeeper"')
          .send({ error: 'Autenticazione richiesta.' });
      }
    });
  }

  /** Replays a request on a library app, forwarding only content-type/accept and the JSON body. */
  const inject = (
    target: LibraryTarget,
    request: FastifyRequest,
    url = request.url,
  ): Promise<Injected> => {
    const headers: Record<string, string> = {};
    for (const name of ['content-type', 'accept']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    return target.app.inject({
      method: request.method as HTTPMethods,
      url,
      headers,
      payload:
        request.body === undefined ? undefined : JSON.stringify(request.body),
    });
  };
  /** Sends an injected response back to the client unchanged. */
  const relay = (reply: FastifyReply, response: Injected): FastifyReply => {
    for (const [name, value] of Object.entries(response.headers)) {
      if (!SKIPPED_HEADERS.has(name) && value !== undefined) {
        reply.header(name, value);
      }
    }
    return reply.code(response.statusCode).send(response.rawPayload);
  };
  const forward = async (
    target: LibraryTarget,
    request: FastifyRequest,
    reply: FastifyReply,
  ) => relay(reply, await inject(target, request));
  const fail = (reply: FastifyReply, status: number, error: string) =>
    reply.code(status).send(ApiErrorResponseSchema.parse({ error }));

  /** Routes by inbox id; an unknown id falls back to the primary library, which answers 404. */
  const ownerOfItem = (id: string): LibraryTarget =>
    targets.find((target) => getInboxItem(target.database, id)) ?? primary;

  /** Checks existence through the symlink-safe resolver; any failure counts as absent. */
  const hasPath = async (
    target: LibraryTarget,
    path: string,
  ): Promise<boolean> => {
    try {
      await lstat(await resolveSafeLibraryPath(target.libraryRoot, path));
      return true;
    } catch {
      return false;
    }
  };
  /**
   * Routes a destructive request by library path. If the path exists in both
   * libraries it is ambiguous, so the request is refused (409) rather than guessed.
   */
  const ownerOfPath = async (
    path: unknown,
    reply: FastifyReply,
  ): Promise<LibraryTarget | undefined> => {
    if (typeof path !== 'string' || !path) return primary;
    const found = await Promise.all(
      targets.map((target) => hasPath(target, path)),
    );
    if (found[0] && found[1]) {
      fail(
        reply,
        409,
        'Il percorso esiste in entrambe le librerie: operazione annullata per sicurezza.',
      );
      return undefined;
    }
    return found[1] ? secondary : primary;
  };

  server.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/api/inbox',
    async (request) => {
      const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(request.query.limit ?? '100', 10) || 100),
      );
      const offset = Math.max(
        0,
        Number.parseInt(request.query.offset ?? '0', 10) || 0,
      );
      // Merged view: stable order by creation time, then id, so pagination is consistent.
      const items = targets
        .flatMap((target) => listInboxItems(target.database))
        .sort(
          (left, right) =>
            left.createdAt.localeCompare(right.createdAt) ||
            left.id.localeCompare(right.id),
        )
        .slice(offset, offset + limit);
      return ApiInboxListResponseSchema.parse({
        items: items.map(toApiInboxItem),
      });
    },
  );

  server.post('/api/inbox/retry', async (request, reply) => {
    const responses = await Promise.all(
      targets.map((target) => inject(target, request)),
    );
    const failed = responses.find((response) => response.statusCode !== 200);
    if (failed) return relay(reply, failed);
    const retried = responses.reduce(
      (total, response) =>
        total + (response.json<{ retried: number }>().retried ?? 0),
      0,
    );
    return reply.send({ retried });
  });

  for (const url of ['/api/inbox/:id', '/api/inbox/:id/*']) {
    server.route<{ Params: { id: string } }>({
      method: ['GET', 'PUT', 'POST'],
      url,
      handler: (request, reply) =>
        forward(ownerOfItem(request.params.id), request, reply),
    });
  }

  server.get('/api/library', async (request, reply) => {
    const responses = await Promise.all(
      targets.map((target) => inject(target, request)),
    );
    const failed = responses.find((response) => response.statusCode !== 200);
    if (failed) return relay(reply, failed);
    const [movies, series] = responses.map((response) =>
      ApiLibraryResponseSchema.parse(response.json()),
    ) as [ApiLibraryResponse, ApiLibraryResponse];
    return ApiLibraryResponseSchema.parse(mergeLibraries(movies, series));
  });

  /** Read-only lookups: try the requested/primary library, falling back to TV on 404. */
  const findFirst = async (request: FastifyRequest, reply: FastifyReply) => {
    const explicit =
      (request.query as { library?: string }).library === SECONDARY_LIBRARY;
    if (explicit) return relay(reply, await inject(secondary, request));
    const first = await inject(primary, request);
    if (first.statusCode !== 404) return relay(reply, first);
    const second = await inject(secondary, request);
    return relay(reply, second.statusCode === 404 ? first : second);
  };
  server.get('/api/library/artwork', findFirst);
  server.get('/api/library/video-info', findFirst);
  server.get('/api/library/media', findFirst);

  for (const url of [
    '/api/library/companions/delete',
    '/api/library/movie/delete',
  ]) {
    server.post<{ Body: { videoPath?: unknown } }>(
      url,
      async (request, reply) => {
        const owner = await ownerOfPath(request.body?.videoPath, reply);
        return owner ? forward(owner, request, reply) : reply;
      },
    );
  }

  server.get('/api/history', async (_request, reply) => {
    const batches = targets
      .flatMap((target) => target.operationExecutor.listHistory())
      .sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) ||
          right.id.localeCompare(left.id),
      );
    return reply.send(ApiHistoryResponseSchema.parse({ batches }));
  });

  server.post<{ Params: { id: string } }>(
    '/api/history/:id/undo',
    (request, reply) => {
      const owner =
        targets.find((target) =>
          target.operationExecutor
            .listHistory()
            .some((batch) => batch.id === request.params.id),
        ) ?? primary;
      return forward(owner, request, reply);
    },
  );

  server.get('/api/events', (request, reply) =>
    streamInboxEvents(
      request,
      reply,
      {
        inboxEvents,
        listItems: () =>
          targets.flatMap((target) => listInboxItems(target.database)),
      },
      eventStreams,
    ),
  );

  // Everything else (settings, health, restart, accept, ...) belongs to the primary library.
  server.all('/api/*', (request, reply) => forward(primary, request, reply));

  server.addHook('preClose', async () => {
    for (const stream of eventStreams) stream.end();
    eventStreams.clear();
  });
  server.addHook('onReady', async () => {
    for (const target of targets) await target.app.ready();
  });
  server.addHook('onClose', async () => {
    for (const target of targets) await target.app.close();
  });

  return server;
}

/**
 * Merges the TV library into the movie library response. Series with the same
 * key are combined season by season; TV artwork URLs are tagged for routing.
 */
export function mergeLibraries(
  movies: ApiLibraryResponse,
  tv: ApiLibraryResponse,
): ApiLibraryResponse {
  const tag = (url: string | null | undefined) =>
    url ? `${url}&library=${SECONDARY_LIBRARY}` : url;
  const series = new Map<string, ApiLibraryResponse['series'][number]>();
  const add = (
    group: ApiLibraryResponse['series'][number],
    secondary: boolean,
  ) => {
    const incoming = {
      ...group,
      posterUrl: secondary ? (tag(group.posterUrl) ?? null) : group.posterUrl,
    };
    const existing = series.get(group.key);
    if (!existing) {
      series.set(group.key, incoming);
      return;
    }
    existing.posterUrl ??= incoming.posterUrl;
    for (const season of incoming.seasons) {
      const match = existing.seasons.find(
        (entry) => entry.season === season.season,
      );
      if (match) match.episodes.push(...season.episodes);
      else existing.seasons.push(season);
    }
  };
  for (const group of movies.series) add(group, false);
  for (const group of tv.series) add(group, true);
  for (const group of series.values()) {
    group.seasons.sort((left, right) => left.season - right.season);
    for (const season of group.seasons) {
      season.episodes.sort(
        (left, right) =>
          left.episode - right.episode ||
          left.videoPath.localeCompare(right.videoPath),
      );
    }
  }
  return {
    folders: [
      ...movies.folders,
      ...tv.folders.map((folder) => ({
        ...folder,
        posterUrl: tag(folder.posterUrl),
      })),
    ],
    looseFiles: [
      ...movies.looseFiles,
      ...tv.looseFiles.map((file) => ({
        ...file,
        posterUrl: tag(file.posterUrl) ?? null,
      })),
    ],
    series: [...series.values()].sort((left, right) =>
      left.title.localeCompare(right.title),
    ),
    movieDeletionEnabled: movies.movieDeletionEnabled,
  };
}
