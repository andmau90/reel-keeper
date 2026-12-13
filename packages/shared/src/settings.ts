/**
 * Zod contracts for server settings and server-instance control endpoints.
 * Responses never expose credentials such as the TMDB token.
 */
import { z } from 'zod';

const seconds = z.number().int().min(1).max(2_147_483);
const libraryRoot = z.string().trim().min(1).max(4096);
/** Empty or absent means that series share the movie library root. */
const tvLibraryRoot = z.string().trim().max(4096);
const accessToken = z.string().trim().min(1).max(4096).regex(/^\S+$/);

/** Validates the editable server preferences without exposing credentials. */
export const ServerSettingsValuesSchema = z.object({
  libraryRoot,
  tvLibraryRoot: tvLibraryRoot.default(''),
  pollIntervalSeconds: seconds,
  stabilitySeconds: z.number().int().positive(),
  tmdbTokenConfigured: z.boolean(),
  automaticWrites: z.boolean().default(true),
  paused: z.boolean().default(false),
  exclusions: z.array(z.string().trim().min(1).max(4096)).default([]),
});

/** Validates explicit, restart-required server preference updates. */
export const ApiSettingsUpdateRequestSchema = z.strictObject({
  libraryRoot,
  tvLibraryRoot: tvLibraryRoot.optional(),
  pollIntervalSeconds: seconds,
  stabilitySeconds: seconds,
  tmdbAccessToken: accessToken.optional(),
  automaticWrites: z.boolean().optional(),
  paused: z.boolean().optional(),
  exclusions: z.array(z.string().trim().min(1).max(4096)).max(1000).optional(),
  approved: z.literal(true),
});

/** Validates the redacted settings shown by the administration page. */
export const ApiSettingsResponseSchema = z.object({
  restartAvailable: z.boolean().default(false),
  active: ServerSettingsValuesSchema,
  saved: ServerSettingsValuesSchema,
  restartRequired: z.boolean(),
  tokenChangePending: z.boolean(),
  canChangeLibrary: z.boolean(),
  canChangeTvLibrary: z.boolean().default(true),
  dataDirectory: z.string(),
  listenHost: z.string(),
  listenPort: z.number().int().min(1).max(65535),
});

/** Identifies the running instance, independently of connection reuse or PIDs. */
export const ApiServerInstanceSchema = z.object({
  instanceId: z.string().uuid(),
});

/** Requires approval before gracefully stopping a supervised server instance. */
export const ApiServerRestartRequestSchema = z.strictObject({
  approved: z.literal(true),
});

/** Requires approval before clearing local application state and restarting. */
export const ApiDatabaseResetRequestSchema = ApiServerRestartRequestSchema;

/** Describes a redacted server settings response. */
export type ApiSettingsResponse = z.infer<typeof ApiSettingsResponseSchema>;
/** Describes an explicitly approved preference update. */
export type ApiSettingsUpdateRequest = z.infer<
  typeof ApiSettingsUpdateRequestSchema
>;
