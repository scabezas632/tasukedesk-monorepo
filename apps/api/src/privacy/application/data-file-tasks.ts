import type { ScheduleTask, Scheduler } from '../../shared/application/scheduler.js';
import { storedFileOf } from '../domain/data-file.js';
import type { PersonalDataRequestSnapshot } from '../domain/personal-data-request.js';

/** The scheduled tasks of the file of a request (ADR-0191 §3): one writes it and the other deletes it. */
export const PREPARE_DATA_FILE_TASK = 'privacy.prepare-data-file';
export const DELETE_DATA_FILE_TASK = 'privacy.delete-data-file';

/** With its time in the key: one that has to go now does not wait for the end that was planned. */
const taskOf = (type: string, requestId: string, fileId: string, runAt: Date): ScheduleTask => ({ type, payload: { requestId, fileId }, runAt, dedupeKey: `${type}:${fileId}:${runAt.toISOString()}` });

export const preparationOf = (requestId: string, fileId: string, now: Date): ScheduleTask => taskOf(PREPARE_DATA_FILE_TASK, requestId, fileId, now);
export const deletionOf = (requestId: string, fileId: string, at: Date): ScheduleTask => taskOf(DELETE_DATA_FILE_TASK, requestId, fileId, at);

/** Whatever takes the place of a file, or closes its request, leaves the one before in the store: it goes now. */
export async function planDeletionOfReplaced(scheduler: Pick<Scheduler, 'schedule'>, before: PersonalDataRequestSnapshot, after: PersonalDataRequestSnapshot, now: Date): Promise<void> {
  const fileId = storedFileOf(before.disclosure);
  if (fileId !== null && fileId !== storedFileOf(after.disclosure)) await scheduler.schedule(deletionOf(after.id, fileId, now));
}
