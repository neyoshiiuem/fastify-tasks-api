import type {
  Page,
  Pagination,
  Project,
  RefreshToken,
  SortOrder,
  Task,
  TaskPriority,
  TaskStatus,
  User,
} from '../domain/types.js';

export interface UserRepository {
  /** Throws a CONFLICT AppError if the email is already taken. */
  create(data: { email: string; passwordHash: string; name: string | null }): Promise<User>;
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
}

export interface RefreshTokenRepository {
  create(data: { userId: string; tokenHash: string; expiresAt: Date }): Promise<RefreshToken>;
  findByHash(tokenHash: string): Promise<RefreshToken | null>;
  /**
   * Atomically revokes a token only if it is still active. Returns false if it
   * was already revoked, which lets callers detect concurrent reuse.
   */
  revokeIfActive(id: string, at: Date): Promise<boolean>;
  revokeAllForUser(userId: string, at: Date): Promise<void>;
}

export interface ProjectListQuery extends Pagination {
  sortBy: 'createdAt' | 'updatedAt' | 'name';
  order: SortOrder;
}

export interface ProjectRepository {
  create(data: { ownerId: string; name: string; description: string | null }): Promise<Project>;
  /** Returns null when the project does not exist or belongs to another user. */
  findOwned(id: string, ownerId: string): Promise<Project | null>;
  listOwned(ownerId: string, query: ProjectListQuery): Promise<Page<Project>>;
  update(id: string, data: { name?: string; description?: string | null }): Promise<Project>;
  delete(id: string): Promise<void>;
}

export interface TaskListQuery extends Pagination {
  status?: TaskStatus;
  priority?: TaskPriority;
  sortBy: 'createdAt' | 'updatedAt' | 'dueDate' | 'priority' | 'title';
  order: SortOrder;
}

export interface TaskCreateData {
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
}

export type TaskUpdateData = Partial<Omit<TaskCreateData, 'projectId'>>;

export interface TaskRepository {
  create(data: TaskCreateData): Promise<Task>;
  /** Returns null when the task does not exist or its project belongs to another user. */
  findOwned(id: string, ownerId: string): Promise<Task | null>;
  listForProject(projectId: string, query: TaskListQuery): Promise<Page<Task>>;
  update(id: string, data: TaskUpdateData): Promise<Task>;
  delete(id: string): Promise<void>;
}

export interface Repositories {
  users: UserRepository;
  refreshTokens: RefreshTokenRepository;
  projects: ProjectRepository;
  tasks: TaskRepository;
}
