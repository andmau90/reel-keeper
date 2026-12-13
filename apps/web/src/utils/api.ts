import {
  ApiErrorResponseSchema,
  ApiInboxListResponseSchema,
  type ApiInboxListResponse,
} from '@reelkeeper/shared';

/** Minimal schema contract, satisfied by any Zod schema. */
interface ApiParser<T> {
  parse(value: unknown): T;
}

/** Error raised for non-2xx API responses, carrying the server's message. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    /** Machine-readable reason; `destination_exists` means the target path is already taken. */
    readonly code?: 'destination_exists',
  ) {
    super(message);
  }
}

/** Extracts a displayable message from any thrown value. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Fetches JSON and validates the body with `schema`.
 * Non-OK responses throw {@link ApiRequestError} using the API error payload,
 * or a generic Italian message when the payload is not recognised.
 */
export const requestJson = async <T>(
  url: string,
  schema: ApiParser<T>,
  init?: RequestInit,
): Promise<T> => {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...init?.headers,
    },
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = ApiErrorResponseSchema.safeParse(body);
    throw new ApiRequestError(
      error.success
        ? error.data.error
        : `Richiesta non riuscita (${response.status}).`,
      error.success ? error.data.code : undefined,
    );
  }
  return schema.parse(body);
};

const INBOX_PAGE_SIZE = 100;

/** Loads every inbox item; the API returns at most one page at a time. */
export const requestInboxItems = async (): Promise<ApiInboxListResponse> => {
  const first = await requestJson('/api/inbox', ApiInboxListResponseSchema);
  const items = [...first.items];
  let page = first;
  while (page.items.length === INBOX_PAGE_SIZE) {
    page = await requestJson(
      `/api/inbox?limit=${INBOX_PAGE_SIZE}&offset=${items.length}`,
      ApiInboxListResponseSchema,
    );
    items.push(...page.items);
  }
  return { items };
};
