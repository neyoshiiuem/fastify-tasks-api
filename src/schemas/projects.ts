import { Type } from '@sinclair/typebox';
import { OrderQuery, PaginationQuery, literalUnion, paginated } from './common.js';

export const ProjectSchema = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    name: Type.String(),
    description: Type.Union([Type.Null(), Type.String()]),
    createdAt: Type.String({ format: 'date-time' }),
    updatedAt: Type.String({ format: 'date-time' }),
  },
  { $id: 'Project', title: 'Project' },
);

export const CreateProjectBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  description: Type.Optional(Type.Union([Type.Null(), Type.String({ maxLength: 2000 })])),
});

export const UpdateProjectBody = Type.Partial(CreateProjectBody, { minProperties: 1 });

export const ListProjectsQuery = Type.Object({
  ...PaginationQuery,
  sortBy: literalUnion(['createdAt', 'updatedAt', 'name'], { default: 'createdAt' }),
  order: OrderQuery,
});

export const ProjectList = paginated(Type.Ref('Project'));
