import { Type, type TSchema } from '@sinclair/typebox';

// Note: in nullable unions, Type.Null() is listed first. Fastify's Ajv coerces
// types, and with string first it would coerce a JSON null into "".

/**
 * Union of string literals built from a readonly array, typed as `T[number]`.
 * (Mapping over an array would otherwise widen the static type to `string`.)
 */
export const literalUnion = <const T extends readonly string[]>(
  values: T,
  options?: { default?: T[number]; description?: string },
) =>
  Type.Unsafe<T[number]>(
    Type.Union(
      values.map((v) => Type.Literal(v)),
      options,
    ),
  );

export const ErrorResponse = Type.Object(
  {
    error: Type.Object({
      statusCode: Type.Integer(),
      code: Type.String(),
      message: Type.String(),
      details: Type.Optional(
        Type.Array(Type.Object({ field: Type.Optional(Type.String()), message: Type.String() })),
      ),
    }),
  },
  { $id: 'ErrorResponse', title: 'ErrorResponse' },
);

export const errorRef = Type.Ref('ErrorResponse');

export const IdParams = Type.Object({ id: Type.String({ format: 'uuid' }) });

export const PaginationQuery = {
  page: Type.Integer({ minimum: 1, default: 1 }),
  pageSize: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
};

export const OrderQuery = literalUnion(['asc', 'desc'], { default: 'desc' });

export const PageMeta = Type.Object({
  page: Type.Integer(),
  pageSize: Type.Integer(),
  total: Type.Integer(),
  totalPages: Type.Integer(),
});

export const paginated = <T extends TSchema>(item: T) =>
  Type.Object({ data: Type.Array(item), meta: PageMeta });

export const pageMeta = (page: number, pageSize: number, total: number) => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});
