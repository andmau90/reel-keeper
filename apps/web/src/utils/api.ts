import { ApiErrorResponseSchema } from '@reelkeeper/shared';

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
