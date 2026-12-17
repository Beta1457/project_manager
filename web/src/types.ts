import type { DiagramEdge, DiagramNode, DiagramSettings } from './diagram/model';

export interface Status {
  id: string;
  label: string;
  color: string;
}

export interface Category {
  id: number;
  name: string;
  color: string;
}

export interface Project {
  id: number;
  /** Task key prefix, e.g. "APP" for APP-12. Unique on the server. */
  key: string;
  name: string;
  color: string;
  taskCount: number;
  openTaskCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Meta {
  project: Pick<Project, 'id' | 'key' | 'name' | 'color'>;
  statuses: Status[];
  priorities: string[];
  types: string[];
  typeColors: Record<string, string>;
  categories: Category[];
  /** How many levels deep sub-tasks can go (a top-level task's sub-tasks are level 1). */
  maxSubtaskDepth: number;
}

export interface Task {
  /** Unique on the server (used in ?task= links); `number` counts up per project. */
  id: number;
  key: string;
  number: number;
  projectId: number;
  title: string;
  description: string;
  type: string;
  status: string;
  statusLabel: string;
  priority: string;
  epochId: number | null;
  epochName: string | null;
  epochColor: string | null;
  folderId: number | null;
  estimateMinutes: number | null;
  loggedMinutes: number;
  timerRunning: boolean;
  checklist: { done: number; total: number };
  /**
   * Tasks that block this one and that it has caught up with (they are in its column or an earlier one): it
   * waits for them to move on. A blocker that is Ready to Ship doesn't count.
   */
  openBlockers: number;
  /** The task this one is a sub-task of (same project), or null. */
  parentId: number | null;
  parent: { id: number; key: string; title: string } | null;
  /** The tasks above this one, from the top-level task down to its parent ([] for a top-level task). */
  ancestorIds: number[];
  /**
   * Its own sub-tasks: `complete` have moved on to a later column than this task (or both are in the last
   * column), so the count starts again each time it moves on; `done` are at Alpha Complete or later. `all`
   * counts its sub-tasks at every level.
   */
  subtasks: { complete: number; done: number; total: number; all: number };
  /** Set when the task was closed (won't be done, but kept). It keeps its status: reopening puts it back there. */
  closed: Closed | null;
  /** True when its epoch is closed. */
  epochClosed: boolean;
  categories: Category[];
  sortOrder: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** When and why a task or epoch was closed. */
export interface Closed {
  at: string;
  /** '' when none was given. */
  reason: string;
}

export interface ChecklistItem {
  id: number;
  text: string;
  done: boolean;
}

export interface Activity {
  id: number;
  actor: string;
  kind: string;
  message: string;
  createdAt: string;
}

export interface TaskLink {
  id: number;
  kind: 'relates' | 'blocks' | 'duplicates';
  outgoing: boolean;
  /** How the link reads from this task: "blocks", "blocked by", "duplicates", "duplicated by", "relates to". */
  label: string;
  /**
   * A "blocks" link that holds the blocked task up right now (it has caught up with its blocker): on "blocked by",
   * this task waits for the other one; on "blocks", the other task waits for this one.
   */
  blocking: boolean;
  task: { id: number; key: string; title: string; status: string; statusLabel: string; type: string; closed: boolean };
}

export interface TaskDetail extends Task {
  checklistItems: ChecklistItem[];
  links: TaskLink[];
  /** The tasks above it (see ancestorIds), with their keys and titles. */
  ancestors: Array<{ id: number; key: string; title: string }>;
  /** Its own sub-tasks, oldest first (without descriptions). */
  children: Task[];
  activity: Activity[];
}

/** A task as a template stores it. Types, categories and epochs are names, looked up when the template is used. */
export interface TemplateTask {
  title: string;
  description: string;
  type: string | null;
  priority: string | null;
  categories: string[];
  estimateMinutes: number | null;
  checklist: string[];
  /** Null: where the task is added (a sub-task: where its parent is). */
  epoch: string | null;
}

export interface Template extends TemplateTask {
  id: number;
  projectId: number;
  name: string;
  subtasks: TemplateTask[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Epoch {
  id: number;
  folderId: number | null;
  name: string;
  description: string;
  color: string;
  targetDate: string | null;
  estimateMinutes: number | null;
  taskEstimateMinutes: number;
  loggedMinutes: number;
  loggedDirectMinutes: number;
  /** Tasks by status and their total, not counting closed tasks. */
  counts: Record<string, number>;
  total: number;
  shipped: number;
  closedTasks: number;
  closed: Closed | null;
}

export interface Folder {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder: number;
  /** "#rrggbb", or null for the default look. */
  color: string | null;
}

export interface FileItem {
  id: number;
  folderId: number | null;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
}

export interface Tree {
  folders: Folder[];
  epochs: Array<{ id: number; name: string; color: string; folderId: number | null; total: number; shipped: number; closed: boolean }>;
  tasks: Array<{
    id: number;
    key: string;
    title: string;
    status: string;
    type: string;
    folderId: number | null;
    epochId: number | null;
    parentId: number | null;
    closed: boolean;
  }>;
  files: FileItem[];
}

export interface TimeEntry {
  id: number;
  projectId: number;
  taskId: number | null;
  taskKey: string | null;
  taskTitle: string | null;
  epochId: number | null;
  epochName: string | null;
  target: 'task' | 'epoch';
  actor: string;
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  running: boolean;
  note: string;
}

// A diagram's boxes and arrows are typed with the diagram page's logic (diagram/model.ts), which the server's tests share.
export type { DiagramEdge, DiagramNode, DiagramSettings };

export interface Diagram {
  id: number;
  name: string;
  version: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  settings: DiagramSettings;
  updatedAt: string;
}

/** The most a diagram can hold, and how many groups deep a box can be. */
export interface DiagramLimits {
  nodes: number;
  edges: number;
  depth: number;
}

export interface DiagramList {
  /** The usual layers, in order. Boxes can have others. */
  layers: string[];
  limits: DiagramLimits;
  diagrams: Array<{ id: number; name: string; version: number; updatedAt: string; nodeCount: number; edgeCount: number }>;
}

export interface User {
  id: number;
  username: string;
  /** Admins add and remove accounts and see backups. Nobody sees other people's projects. */
  isAdmin: boolean;
}
