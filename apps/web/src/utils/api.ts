import {
  ApiErrorResponseSchema,
  ApiInboxListResponseSchema,
  type ApiInboxListResponse,
} from '@reelkeeper/shared';

interface ApiParser<T> {
  parse(value: unknown): T;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code?: 'destination_exists',
  ) {
    super(message);
  }
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
