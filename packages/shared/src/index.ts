/**
 * Zod contracts shared by server and web: request/response schemas and the
 * types inferred from them. Pure declarations, no runtime I/O.
 */
import { z } from 'zod';
export {
  ApiSettingsResponseSchema,
  ApiSettingsUpdateRequestSchema,
  ServerSettingsValuesSchema,
  ApiServerInstanceSchema,
  ApiServerRestartRequestSchema,
  ApiDatabaseResetRequestSchema,
} from './settings.js';
export type {
  ApiSettingsResponse,
  ApiSettingsUpdateRequest,
} from './settings.js';

/**
 * Validates the server health response shared by the API and web client.
 */
export const ApiHealthResponseSchema = z.object({
  status: z.literal('ok'),
});

/**
 * Represents the response returned by the health endpoint.
 */
export type ApiHealthResponse = z.infer<typeof ApiHealthResponseSchema>;

/** Validates the phase of a long-running background operation. */
export const ActivityPhaseSchema = z.enum([
  'analyzing',
  'saving',
  'organizing',
]);

/** Validates the list of operations currently in progress on the server. */
export const ApiActivitySchema = z.object({
  operations: z.array(
    z.object({
      id: z.string().uuid(),
      phase: ActivityPhaseSchema,
      path: z.string().min(1),
    }),
  ),
});

/** Represents the in-progress operations response. */
export type ApiActivity = z.infer<typeof ApiActivitySchema>;
/** Represents one background operation phase. */
export type ActivityPhase = z.infer<typeof ActivityPhaseSchema>;

/**
 * Validates states returned by the persistent recognition inbox.
 */
export const InboxStatusSchema = z.enum([
  'observing',
  'queued',
  'processing',
  'candidates_found',
  'needs_review',
  'error',
  'missing',
  'organized',
]);

/**
 * Validates one scored TMDB candidate stored in the inbox.
 */
export const ScoredMovieCandidateSchema = z.object({
  candidate: z.object({
    id: z.number().int().positive(),
    title: z.string().min(1),
    originalTitle: z.string().nullish().optional(),
    alternativeTitles: z.array(z.string().min(1)).optional(),
    year: z.number().int().nullish().optional(),
    overview: z.string().optional(),
    posterPath: z.string().nullable().optional(),
    backdropPath: z.string().nullable().optional(),
  }),
  titleScore: z.number().min(0).max(100),
  score: z.number().min(0).max(100),
  yearMatch: z.enum(['exact', 'mismatch', 'unknown']),
});

/**
 * Validates an inbox item returned to the frontend.
 */
export const ApiInboxItemSchema = z.object({
  id: z.string().uuid(),
  sourcePath: z.string().min(1),
  videoPath: z.string().min(1).nullable(),
  status: InboxStatusSchema,
  accepted: z.boolean(),
  acceptedTmdbId: z.number().int().positive().nullable(),
  mediaType: z.enum(['movie', 'episode']).default('movie'),
  season: z.number().int().nonnegative().nullable().default(null),
  episode: z.number().int().nonnegative().nullable().default(null),
  parsedTitle: z.string().nullable(),
  parsedYear: z.number().int().nullable(),
  candidates: z.array(ScoredMovieCandidateSchema),
  reviewReason: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
});

/**
 * Validates a paged-in-memory inbox list response.
 */
export const ApiInboxListResponseSchema = z.object({
  items: z.array(ApiInboxItemSchema),
});

/**
 * Represents the API inbox item.
 */
export type ApiInboxItem = z.infer<typeof ApiInboxItemSchema>;

/**
 * Represents the API inbox list response.
 */
export type ApiInboxListResponse = z.infer<typeof ApiInboxListResponseSchema>;

/**
 * Validates one existing movie folder returned by the library scan.
 */
export const ApiLibraryFolderSchema = z.object({
  folderPath: z.string().min(1),
  videoPaths: z.array(z.string().min(1)).min(1),
  companions: z.array(z.string().min(1)),
  organized: z.boolean(),
  missingFiles: z.array(z.enum(['NFO', 'Poster', 'Fanart'])),
  inboxItemId: z.string().uuid().nullable(),
  posterUrl: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  plot: z.string().nullable().optional(),
});

/** Validates a loose video file found at the movie-library root. */
export const ApiLibraryLooseFileSchema = z.object({
  videoPath: z.string().min(1),
  companions: z.array(z.string().min(1)),
  inboxItemId: z.string().uuid().nullable(),
  posterUrl: z.string().nullable(),
  title: z.string().nullable(),
  plot: z.string().nullable(),
});

/**
 * Validates the existing movie-folder list response.
 */
export const ApiLibraryResponseSchema = z.object({
  folders: z.array(ApiLibraryFolderSchema),
  looseFiles: z.array(ApiLibraryLooseFileSchema),
  movieDeletionEnabled: z.boolean().default(false),
  series: z
    .array(
      z.object({
        key: z.string().min(1),
        title: z.string().min(1),
        year: z.number().int().nullable(),
        posterUrl: z.string().nullable(),
        seasons: z.array(
          z.object({
            season: z.number().int().nonnegative(),
            episodes: z.array(
              z.object({
                episode: z.number().int().nonnegative(),
                videoPath: z.string().min(1),
                companions: z.array(z.string().min(1)),
                inboxItemId: z.string().uuid().nullable(),
                accepted: z.boolean(),
                title: z.string().nullable(),
              }),
            ),
          }),
        ),
      }),
    )
    .default([]),
});

/**
 * Technical details read from a video container. Fields the container does
 * not expose are null; `analysis` states how much could be read.
 */
export const ApiVideoFileInfoSchema = z.object({
  path: z.string().min(1),
  fileName: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: z.string().datetime(),
  container: z.string().nullable(),
  analysis: z.enum(['complete', 'unsupported_container', 'unreadable']),
  durationSeconds: z.number().nonnegative().nullable(),
  bitrateKbps: z.number().nonnegative().nullable(),
  video: z
    .object({
      codec: z.string().nullable(),
      width: z.number().int().positive().nullable(),
      height: z.number().int().positive().nullable(),
      frameRate: z.number().positive().nullable(),
    })
    .nullable(),
  audioTracks: z.array(
    z.object({
      codec: z.string().nullable(),
      channels: z.number().int().positive().nullable(),
      sampleRate: z.number().positive().nullable(),
      language: z.string().nullable(),
    }),
  ),
  subtitleTracks: z.array(
    z.object({
      codec: z.string().nullable(),
      language: z.string().nullable(),
    }),
  ),
});

/** Represents the technical details of a video file. */
export type ApiVideoFileInfo = z.infer<typeof ApiVideoFileInfoSchema>;

/** One side of a replacement comparison: the existing or the incoming copy. */
export const ApiReplacementSideSchema = z.object({
  videoPath: z.string().min(1),
  title: z.string().nullable(),
  year: z.number().int().nullable(),
  plot: z.string().nullable(),
  posterUrl: z.string().nullable(),
  /** Files that will be moved to the trash when this side is replaced. */
  linkedFiles: z.array(z.string().min(1)),
  file: ApiVideoFileInfoSchema,
});

/** Compares the copy occupying a destination with the incoming copy. */
export const ApiReplacementPreviewSchema = z.object({
  mediaType: z.enum(['movie', 'episode']),
  existing: ApiReplacementSideSchema,
  incoming: ApiReplacementSideSchema,
});

/** Represents one side of a replacement comparison. */
export type ApiReplacementSide = z.infer<typeof ApiReplacementSideSchema>;
/** Represents the existing-versus-incoming replacement comparison. */
export type ApiReplacementPreview = z.infer<typeof ApiReplacementPreviewSchema>;

/** Compares the two videos of a movie folder that needs a selection. */
export const ApiVideoSelectionPreviewSchema = z.object({
  folderPath: z.string().min(1),
  left: ApiReplacementSideSchema,
  right: ApiReplacementSideSchema,
});

/** Validates the resolution chosen for a folder holding two videos. */
export const ApiVideoSelectionActionSchema = z.enum([
  'keep_left',
  'keep_right',
  'split',
]);

/** Validates a selection request; `approved: true` is the explicit user confirmation. */
export const ApiVideoSelectionRequestSchema = z.object({
  action: ApiVideoSelectionActionSchema,
  approved: z.literal(true),
});

/** Validates the result of a selection: the operation batch and any new folder. */
export const ApiVideoSelectionResponseSchema = z.object({
  batchId: z.string().uuid(),
  action: ApiVideoSelectionActionSchema,
  /** Folder created for the right video; null unless the action is `split`. */
  newFolderPath: z.string().min(1).nullable(),
});

/** Represents the comparison of two videos in one movie folder. */
export type ApiVideoSelectionPreview = z.infer<
  typeof ApiVideoSelectionPreviewSchema
>;
/** Represents a video selection action. */
export type ApiVideoSelectionAction = z.infer<
  typeof ApiVideoSelectionActionSchema
>;

/** Validates a request to trash companion files of a video; requires explicit approval. */
export const ApiLibraryCompanionDeleteRequestSchema = z.object({
  videoPath: z.string().min(1),
  filePaths: z.array(z.string().min(1)).min(1),
  approved: z.literal(true),
});

/** Validates a request to trash a movie video; requires explicit approval. */
export const ApiLibraryMovieDeleteRequestSchema = z.object({
  videoPath: z.string().min(1),
  approved: z.literal(true),
});

/** Validates the result of a delete: the operation batch and the paths trashed. */
export const ApiLibraryCompanionDeleteResponseSchema = z.object({
  batchId: z.string().uuid(),
  deletedPaths: z.array(z.string().min(1)),
});

/** Validates the response to an attachment upload into a library folder. */
export const ApiLibraryUploadResponseSchema = z.object({
  path: z.string().min(1),
});

/** Represents one TV series with its seasons and episodes in the library. */
export type ApiLibrarySeries = z.infer<
  typeof ApiLibraryResponseSchema
>['series'][number];
/**
 * Represents a scanned movie folder and its inbox association.
 */
export type ApiLibraryFolder = z.infer<typeof ApiLibraryFolderSchema>;

/**
 * Represents one loose video file at the movie-library root.
 */
export type ApiLibraryLooseFile = z.infer<typeof ApiLibraryLooseFileSchema>;

/**
 * Represents the API library response.
 */
export type ApiLibraryResponse = z.infer<typeof ApiLibraryResponseSchema>;

/**
 * Fields supported by Kodi NFO metadata editing and refresh locks.
 */
export const KodiNfoFieldSchema = z.enum([
  'title',
  'originalTitle',
  'year',
  'releaseDate',
  'plot',
  'tagline',
  'runtime',
  'genres',
  'studios',
  'directors',
  'actors',
  'rating',
]);

/**
 * Represents a Kodi NFO field that can be locked.
 */
export type KodiNfoField = z.infer<typeof KodiNfoFieldSchema>;

/**
 * Editable metadata values sent to and returned by the API.
 */
export const MovieMetadataValuesSchema = z
  .object({
    title: z.string(),
    originalTitle: z.string(),
    year: z.number().int().nullable(),
    releaseDate: z.string().nullable(),
    plot: z.string(),
    tagline: z.string(),
    runtime: z.number().int().positive().nullable(),
    genres: z.array(z.string()),
    studios: z.array(z.string()),
    directors: z.array(z.string()),
    actors: z.array(z.object({ name: z.string(), character: z.string() })),
  })
  .strict();

/**
 * Validates only the metadata fields explicitly changed by a user.
 */
export const MovieMetadataEditValuesSchema = z
  .object({
    title: z.string().trim().min(1).optional(),
    originalTitle: z.string().optional(),
    year: z.number().int().min(1888).max(2100).nullable().optional(),
    releaseDate: z.string().nullable().optional(),
    plot: z.string().optional(),
    tagline: z.string().optional(),
    runtime: z.number().int().positive().nullable().optional(),
    genres: z.array(z.string()).optional(),
    studios: z.array(z.string()).optional(),
    directors: z.array(z.string()).optional(),
    actors: z
      .array(z.object({ name: z.string(), character: z.string() }))
      .optional(),
  })
  .strict();

/**
 * Validates current NFO metadata and persisted field locks.
 */
export const ApiMovieMetadataResponseSchema = z.object({
  tmdbId: z.number().int().positive().nullable(),
  lockedFields: z.array(KodiNfoFieldSchema),
  metadata: MovieMetadataValuesSchema,
});

/**
 * Validates user-edited metadata and explicit filesystem approval.
 */
export const ApiMovieMetadataEditRequestSchema = z.object({
  tmdbId: z.number().int().positive(),
  metadata: MovieMetadataEditValuesSchema,
  lockedFields: z.array(KodiNfoFieldSchema),
  approved: z.literal(true),
});

/**
 * Validates the result of an approved manual metadata edit.
 */
export const ApiMovieMetadataEditResponseSchema = z.object({
  batchId: z.string().uuid(),
  current: ApiMovieMetadataResponseSchema,
});

/**
 * Validates an approved request to accept a TMDB match and create metadata/artwork.
 */
export const ApiMovieMetadataRefreshRequestSchema = z.object({
  tmdbId: z.number().int().positive(),
  replaceArtwork: z.boolean().optional(),
  replaceExisting: z.boolean().optional(),
  organize: z.boolean().optional(),
  approved: z.literal(true),
});

/**
 * Represents the result of accepting a TMDB match and refreshing metadata.
 */
export const ApiMovieMetadataRefreshResponseSchema =
  ApiMovieMetadataEditResponseSchema.extend({
    moveBatchId: z.string().uuid().nullable().optional(),
    moveStatus: z.enum(['moved', 'no_op', 'review']).optional(),
  });

/**
 * Represents editable metadata values.
 */
export type MovieMetadataValues = z.infer<typeof MovieMetadataValuesSchema>;

/**
 * Represents only fields explicitly changed by a user.
 */
export type MovieMetadataEditValues = z.infer<
  typeof MovieMetadataEditValuesSchema
>;
/**
 * Represents a current metadata response.
 */
export type ApiMovieMetadataResponse = z.infer<
  typeof ApiMovieMetadataResponseSchema
>;

/**
 * Represents an approved manual metadata edit.
 */
export type ApiMovieMetadataEditRequest = z.infer<
  typeof ApiMovieMetadataEditRequestSchema
>;

/**
 * Represents the result of a manual metadata edit.
 */
export type ApiMovieMetadataEditResponse = z.infer<
  typeof ApiMovieMetadataEditResponseSchema
>;
/** Represents a request to accept a TMDB match and refresh metadata. */
export type ApiMovieMetadataRefreshRequest = z.infer<
  typeof ApiMovieMetadataRefreshRequestSchema
>;
/** Represents the result of a metadata refresh. */
export type ApiMovieMetadataRefreshResponse = z.infer<
  typeof ApiMovieMetadataRefreshResponseSchema
>;

const OperationStatusSchema = z.enum([
  'pending',
  'completed',
  'failed',
  'undone',
]);

/**
 * Validates an operation included in a history batch.
 */
export const ApiHistoryOperationSchema = z.object({
  type: z.enum(['mkdir', 'move', 'rename', 'write_nfo', 'write_image']),
  sourcePath: z.string().nullable(),
  destinationPath: z.string(),
  status: OperationStatusSchema,
});

/**
 * Validates one reversible operation batch in the history view.
 */
export const ApiHistoryBatchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum([
    'pending',
    'completed',
    'failed',
    'partial_failure',
    'undoing',
    'partial_undo',
    'undone',
  ]),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  undoneAt: z.string().datetime().nullable(),
  errorMessage: z.string().nullable(),
  operations: z.array(ApiHistoryOperationSchema),
});

/**
 * Validates the operation history response.
 */
export const ApiHistoryResponseSchema = z.object({
  batches: z.array(ApiHistoryBatchSchema),
});

/**
 * Validates explicit confirmation before undoing an operation batch.
 */
export const ApiHistoryUndoRequestSchema = z.object({
  approved: z.literal(true),
});

/**
 * Validates the result of a completed operation undo.
 */
export const ApiHistoryUndoResponseSchema = z.object({
  batchId: z.string().uuid(),
  status: z.literal('undone'),
});

/**
 * Represents an operation history batch.
 */
export type ApiHistoryBatch = z.infer<typeof ApiHistoryBatchSchema>;

/**
 * Validates API error responses.
 */
export const ApiErrorResponseSchema = z.object({
  error: z.string().min(1),
  code: z.enum(['destination_exists']).optional(),
});

const MovieMetadataSchema = z.object({
  title: z.string().trim().min(1),
  year: z.number().int().min(1888).max(2100).nullable(),
});

/**
 * Validates an input to the pure movie placement planner.
 */
export const MoviePlacementRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('loose_file'),
    sourcePath: z.string().min(1),
    movie: MovieMetadataSchema,
    companions: z.array(z.string().min(1)).default([]),
    existingPaths: z.array(z.string().min(1)).default([]),
  }),
  z.object({
    kind: z.literal('existing_folder'),
    folderPath: z.string().min(1),
    videoPaths: z.array(z.string().min(1)).min(1),
    movie: MovieMetadataSchema,
    companions: z.array(z.string().min(1)).default([]),
    existingPaths: z.array(z.string().min(1)).default([]),
  }),
]);

/**
 * Represents the input needed to plan a movie's location and filenames.
 */
export type MoviePlacementRequest = z.infer<typeof MoviePlacementRequestSchema>;

/**
 * Represents placement input before defaults for optional lists are applied.
 */
export type MoviePlacementInput = z.input<typeof MoviePlacementRequestSchema>;
