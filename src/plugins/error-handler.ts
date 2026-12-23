import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError, type ErrorDetail } from '../lib/errors.js';

interface ErrorBody {
  error: { statusCode: number; code: string; message: string; details?: ErrorDetail[] };
}

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

const body = (
  statusCode: number,
  code: string,
  message: string,
  details?: ErrorDetail[],
): ErrorBody => ({
  error: { statusCode, code, message, ...(details && { details }) },
});

/**
 * Every error response has the shape `{ error: { statusCode, code, message, details? } }`.
 */
export function registerErrorHandler(app: FastifyInstance) {
  app.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send(body(404, 'NOT_FOUND', `Route ${request.method} ${request.url} not found`));
  });

  app.setErrorHandler((err: FastifyError | AppError, request, reply) => {
    if (err instanceof AppError) {
      return reply
        .code(err.statusCode)
        .send(body(err.statusCode, err.code, err.message, err.details));
    }

    if (err.validation) {
      const details = err.validation.map((v) => ({
        field: v.instancePath ? v.instancePath.slice(1).replaceAll('/', '.') : undefined,
        message: v.message ?? 'is invalid',
      }));
      return reply
        .code(400)
        .send(
          body(
            400,
            'VALIDATION_ERROR',
            `Invalid request ${err.validationContext ?? 'input'}`,
            details,
          ),
        );
    }

    const statusCode = err.statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err }, 'unhandled error');
      return reply.code(500).send(body(500, 'INTERNAL_ERROR', 'Internal server error'));
    }

    // Known 4xx errors raised by Fastify or its plugins (bad JSON, missing auth header, ...).
    return reply
      .code(statusCode)
      .send(body(statusCode, STATUS_CODES[statusCode] ?? 'ERROR', err.message));
  });
}
