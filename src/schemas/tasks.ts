import { Type } from '@sinclair/typebox';
import { TASK_PRIORITIES, TASK_STATUSES } from '../domain/types.js';
import { OrderQuery, PaginationQuery, literalUnion, paginated } from './common.js';

const Status = literalUnion(TASK_STATUSES);
const Priority = literalUnion(TASK_PRIORITIES);
const DueDate = Type.Union([Type.Null(), Type.String({ format: 'date-time' })]);

export const TaskSchema = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    projectId: Type.String({ format: 'uuid' }),
    title: Type.String(),
    description: Type.Union([Type.Null(), Type.String()]),
    status: Status,
    priority: Priority,
    dueDate: DueDate,
    createdAt: Type.String({ format: 'date-time' }),
    updatedAt: Type.String({ format: 'date-time' }),
  },
  { $id: 'Task', title: 'Task' },
);

export const CreateTaskBody = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 200 }),
  description: Type.Optional(Type.Union([Type.Null(), Type.String({ maxLength: 5000 })])),
  status: Type.Optional(Status),
  priority: Type.Optional(Priority),
  dueDate: Type.Optional(DueDate),
});

export const UpdateTaskBody = Type.Partial(CreateTaskBody, { minProperties: 1 });

export const ListTasksQuery = Type.Object({
  ...PaginationQuery,
  status: Type.Optional(Status),
  priority: Type.Optional(Priority),
  sortBy: literalUnion(['createdAt', 'updatedAt', 'dueDate', 'priority', 'title'], {
    default: 'createdAt',
  }),
  order: OrderQuery,
});

export const ProjectIdParams = Type.Object({ projectId: Type.String({ format: 'uuid' }) });

export const TaskList = paginated(Type.Ref('Task'));
