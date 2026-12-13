/**
 * Process-level HTTP routes: optional Basic-auth gate (health stays public),
 * instance identity, approved graceful restart, health and settings.
 * Settings responses are never cached and request bodies are never logged.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  ApiDatabaseResetRequestSchema,
  ApiHealthResponseSchema,
  ApiServerRestartRequestSchema,
  ApiSettingsResponseSchema,
  ApiSettingsUpdateRequestSchema,
} from '@reelkeeper/shared';
import { isAuthorized } from './access-control.js';
import { SettingsError, type ServerSettings } from './settings.js';

/** Dependencies of the process-level routes. */
export interface ServerRouteOptions {
  /** Requires HTTP Basic authentication for every endpoint but health. */
  accessPassword?: string;
  /** Gracefully stops this process; the supervisor starts its replacement. */
  restart?: () => Promise<void>;
  /** Clears local application state, then gracefully restarts the process. */
  resetDatabase?: () => Promise<void>;
  /** Restart-only server settings with credential-redacted responses. */
  settings?: Pick<ServerSettings, 'get' | 'update'>;
}

/**
 * Registers authentication, instance identity, restart, health and settings
 * endpoints.
 */
export function registerServerRoutes(
  server: FastifyInstance,
  options: ServerRouteOptions,
): void {
  // Random per process: clients compare it to detect that a restart completed.
  const instanceId = randomUUID();
  const accessPassword = options.accessPassword;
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
  // Guards against concurrent restart requests (409 once one is accepted).
  let restarting = false;
  const settingsResponse = () =>
    ApiSettingsResponseSchema.parse({
      ...options.settings?.get(),
      restartAvailable: Boolean(options.restart),
    });

  server.get('/api/server/instance', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { instanceId };
  });

  server.post<{ Body: unknown }>(
    '/api/server/restart',
    {
      onResponse: async (_request, reply) => {
        // Restart only after the 202 response is sent, so the client gets its answer.
        if (reply.statusCode !== 202) return;
        setImmediate(() => {
          void options.restart?.().catch((error: unknown) => {
            server.log.error({ err: error }, 'Server restart failed.');
          });
        });
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!ApiServerRestartRequestSchema.safeParse(request.body).success) {
        return reply
          .code(400)
          .send({ error: 'Il riavvio richiede una conferma esplicita.' });
      }
      if (!options.restart) {
        return reply.code(503).send({
          error:
            'Riavvio non disponibile: avvia il server tramite il supervisore.',
        });
      }
      if (restarting) {
        return reply.code(409).send({ error: 'Riavvio già in corso.' });
      }
      restarting = true;
      return reply.code(202).send({ instanceId });
    },
  );

  let resettingDatabase = false;
  server.post<{ Body: unknown }>(
    '/api/server/database',
    {
      onResponse: async (_request, reply) => {
        if (reply.statusCode !== 202) return;
        setImmediate(() => {
          void options.resetDatabase?.().catch((error: unknown) => {
            server.log.error({ err: error }, 'Database reset failed.');
          });
        });
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!ApiDatabaseResetRequestSchema.safeParse(request.body).success) {
        return reply.code(400).send({
          error: 'La re-inizializzazione richiede una conferma esplicita.',
        });
      }
      if (!options.resetDatabase) {
        return reply.code(503).send({
          error:
            'Re-inizializzazione non disponibile: avvia il server tramite il supervisore.',
        });
      }
      if (resettingDatabase) {
        return reply
          .code(409)
          .send({ error: 'Re-inizializzazione già in corso.' });
      }
      resettingDatabase = true;
      return reply.code(202).send({ instanceId });
    },
  );

  server.get('/api/health', async () =>
    ApiHealthResponseSchema.parse({ status: 'ok' }),
  );

  server.get('/api/settings', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.settings) {
      return reply
        .code(503)
        .send({ error: 'Le impostazioni server non sono disponibili.' });
    }
    return settingsResponse();
  });

  server.put<{ Body: unknown }>(
    '/api/settings',
    {
      errorHandler: (error, request, reply) => {
        request.log.warn('Settings request rejected without logging its body.');
        const code =
          error.statusCode && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode
            : 500;
        return reply.header('Cache-Control', 'no-store').code(code).send({
          error: 'Richiesta impostazioni non valida o non elaborabile.',
        });
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!options.settings) {
        return reply
          .code(503)
          .send({ error: 'Le impostazioni server non sono disponibili.' });
      }
      const parsed = ApiSettingsUpdateRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error:
            'Impostazioni non valide: verifica i percorsi, i tempi e la conferma.',
        });
      }
      try {
        options.settings.update(parsed.data);
        return settingsResponse();
      } catch (error) {
        if (error instanceof SettingsError) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        request.log.error('Server settings update failed.');
        return reply
          .code(500)
          .send({ error: 'Impossibile aggiornare le impostazioni server.' });
      }
    },
  );
}
