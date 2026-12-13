/**
 * Routes for operation history, approved undo and the SSE event stream.
 * Undo is limited to completed or partially undone batches and runs under the
 * library lock; actual filesystem safety lives in OperationExecutor.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ApiErrorResponseSchema,
  ApiHistoryResponseSchema,
  ApiHistoryUndoRequestSchema,
  ApiHistoryUndoResponseSchema,
  ApiInboxListResponseSchema,
} from '@reelkeeper/shared';
import type { SqliteDatabase } from './db/connection.js';
import type { InboxEventBus } from './inbox-events.js';
import { listInboxItems } from './filesystem/library-watcher.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';
import { toApiInboxItem } from './library-view.js';

/** Dependencies of the history, undo and live-event routes. */
export interface HistoryRouteOptions {
  database?: SqliteDatabase;
  inboxEvents?: InboxEventBus;
  operationExecutor?: Pick<
    OperationExecutor,
    'executePlan' | 'listHistory' | 'undoBatch'
  >;
}

/**
 * Registers operation history, undo and the live inbox event stream.
 *
 * @returns The open event streams, closed by the caller before shutdown.
 */
export function registerHistoryRoutes(
  server: FastifyInstance,
  options: HistoryRouteOptions,
): Set<import('node:http').ServerResponse> {
  const eventStreams = new Set<import('node:http').ServerResponse>();

  server.get('/api/history', async (_request, reply) => {
    if (!options.operationExecutor) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Operation history is not configured.',
        }),
      );
    }

    return ApiHistoryResponseSchema.parse({
      batches: options.operationExecutor.listHistory(),
    });
  });

  server.post<{ Params: { id: string }; Body: unknown }>(
    '/api/history/:id/undo',
    async (request, reply) => {
      if (!options.operationExecutor) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Operation history is not configured.',
          }),
        );
      }
      if (!ApiHistoryUndoRequestSchema.safeParse(request.body).success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'Explicit approval is required before undoing operations.',
          }),
        );
      }

      const history = options.operationExecutor.listHistory();
      const batch = history.find((entry) => entry.id === request.params.id);
      if (!batch) {
        return reply.code(404).send(
          ApiErrorResponseSchema.parse({
            error: 'Operation batch was not found.',
          }),
        );
      }
      if (batch.status !== 'completed' && batch.status !== 'partial_undo') {
        return reply.code(409).send(
          ApiErrorResponseSchema.parse({
            error: `Operation batch cannot be undone from ${batch.status}.`,
          }),
        );
      }

      // Serialize with the watcher so undo never races a running organization.
      const undo = options.operationExecutor.undoBatch.bind(
        options.operationExecutor,
        batch.id,
      );
      const result = options.inboxEvents
        ? await options.inboxEvents.withLibraryLock(undo)
        : await undo();
      if (options.database) {
        for (const item of listInboxItems(options.database)) {
          options.inboxEvents?.publish(item);
        }
      }
      return ApiHistoryUndoResponseSchema.parse(result);
    },
  );

  server.get('/api/events', (request, reply) => {
    if (!options.database || !options.inboxEvents) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Inbox event stream is not configured.',
        }),
      );
    }
    const database = options.database;
    return streamInboxEvents(
      request,
      reply,
      {
        inboxEvents: options.inboxEvents,
        listItems: () => listInboxItems(database),
      },
      eventStreams,
    );
  });
  return eventStreams;
}

/** Streams inbox updates to one browser client as server-sent events. */
export function streamInboxEvents(
  request: FastifyRequest,
  reply: FastifyReply,
  source: {
    inboxEvents: InboxEventBus;
    listItems: () => ReturnType<typeof listInboxItems>;
  },
  eventStreams: Set<import('node:http').ServerResponse>,
): FastifyReply {
  const { inboxEvents, listItems } = source;
  reply.hijack();
  const response = reply.raw;
  eventStreams.add(response);
  response.writeHead(200, {
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Content-Type': 'text/event-stream; charset=utf-8',
    'X-Accel-Buffering': 'no',
  });

  const send = (event: string, data: unknown) => {
    if (!response.destroyed) {
      response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };
  const unsubscribe = inboxEvents.subscribe((item) => {
    send('inbox.updated', toApiInboxItem(item));
  });
  const unsubscribeActivity = inboxEvents.subscribeActivity((activity) => {
    send('activity.updated', activity);
  });
  // Comment frames keep proxies from closing an idle stream.
  const heartbeat = setInterval(() => {
    if (!response.destroyed) {
      response.write(': heartbeat\n\n');
    }
  }, 15_000);
  let closed = false;
  const cleanup = () => {
    if (closed) {
      return;
    }
    closed = true;
    eventStreams.delete(response);
    clearInterval(heartbeat);
    unsubscribe();
    unsubscribeActivity();
    request.raw.off('close', cleanup);
    response.off('close', cleanup);
  };
  request.raw.on('close', cleanup);
  response.on('close', cleanup);

  // New clients get the full state first, then incremental updates.
  send(
    'inbox.snapshot',
    ApiInboxListResponseSchema.parse({
      items: listItems().map(toApiInboxItem),
    }),
  );
  send('activity.updated', inboxEvents.getActivity());
  return reply;
}
