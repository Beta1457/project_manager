import { useCallback } from 'react';
import { api, V1 } from './api';
import { askConfirm } from './components/Confirm';
import { useToast } from './components/Toast';
import { useMutate } from './mutate';
import type { Epoch, Task } from './types';
import { plural } from './util';

/** Longest reason the server keeps (CLOSE_REASON_MAX). */
const REASON_MAX = 500;
const REASON = { label: 'Reason (optional)', placeholder: 'e.g. Duplicate, cut from scope, no longer needed', maxLength: REASON_MAX };

/**
 * Closing keeps a task or epoch that won't be done: it is hidden from the board, lists and pickers (unless
 * "Show closed" is on) and left out of progress counts. Reopening puts a task back in the column it was in.
 */
export function useClosing() {
  const mutate = useMutate();
  const toast = useToast();

  const closeTask = useCallback(
    async (task: Pick<Task, 'id' | 'key' | 'title' | 'subtasks'>) => {
      const answer = await askConfirm({
        title: `Close ${task.key}?`,
        body: `"${task.title}" is kept with its history, but hidden from the board and lists. You can reopen it later.`,
        input: REASON,
        ...(task.subtasks.all > 0 ? { checkbox: 'Also close its sub-tasks', checkboxDefault: true } : {}),
        confirmLabel: 'Close task',
        danger: false,
      });
      if (!answer.ok) return false;
      const done = await mutate(
        () => api.post<{ closedCount: number }>(`${V1}/tasks/${task.id}/close`, { reason: answer.text, withSubtasks: answer.checked }),
        ['tasks'],
      );
      if (done) toast(done.closedCount > 1 ? `Closed ${plural(done.closedCount, 'task')}` : `Closed ${task.key}`);
      return !!done;
    },
    [mutate, toast],
  );

  const reopenTask = useCallback(
    async (task: Pick<Task, 'id' | 'key'>) => {
      const done = await mutate(() => api.post(`${V1}/tasks/${task.id}/reopen`, {}), ['tasks']);
      if (done) toast(`Reopened ${task.key}`);
      return !!done;
    },
    [mutate, toast],
  );

  const closeEpoch = useCallback(
    async (epoch: Pick<Epoch, 'id' | 'name' | 'total'>) => {
      const answer = await askConfirm({
        title: `Close epoch "${epoch.name}"?`,
        body: 'It is kept with its history and time, but hidden from the epoch list and pickers. You can reopen it later.',
        input: REASON,
        ...(epoch.total > 0 ? { checkbox: `Also close its ${plural(epoch.total, 'open task')}`, checkboxDefault: true } : {}),
        confirmLabel: 'Close epoch',
        danger: false,
      });
      if (!answer.ok) return false;
      const done = await mutate(
        () => api.post<{ closedTaskCount: number }>(`${V1}/epochs/${epoch.id}/close`, { reason: answer.text, withTasks: answer.checked }),
        ['epochs', 'tasks'],
      );
      if (done) toast(done.closedTaskCount ? `Closed "${epoch.name}" and ${plural(done.closedTaskCount, 'task')}` : `Closed "${epoch.name}"`);
      return !!done;
    },
    [mutate, toast],
  );

  const reopenEpoch = useCallback(
    async (epoch: Pick<Epoch, 'id' | 'name' | 'closedTasks'>) => {
      let withTasks = false;
      if (epoch.closedTasks > 0) {
        const answer = await askConfirm({
          title: `Reopen epoch "${epoch.name}"?`,
          checkbox: `Also reopen its ${plural(epoch.closedTasks, 'closed task')}`,
          checkboxDefault: true,
          confirmLabel: 'Reopen epoch',
          danger: false,
        });
        if (!answer.ok) return false;
        withTasks = answer.checked;
      }
      const done = await mutate(() => api.post<{ reopenedTaskCount: number }>(`${V1}/epochs/${epoch.id}/reopen`, { withTasks }), ['epochs', 'tasks']);
      if (done) toast(done.reopenedTaskCount ? `Reopened "${epoch.name}" and ${plural(done.reopenedTaskCount, 'task')}` : `Reopened "${epoch.name}"`);
      return !!done;
    },
    [mutate, toast],
  );

  return { closeTask, reopenTask, closeEpoch, reopenEpoch };
}
