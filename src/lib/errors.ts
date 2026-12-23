export interface ErrorDetail {
  field?: string;
  message: string;
}

/**
 * An error that is safe to show to API clients. Anything else that reaches the
 * error handler is treated as an unexpected 500 and its message is hidden.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (resource: string) =>
  new AppError(404, 'NOT_FOUND', `${resource} not found`);

export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);
