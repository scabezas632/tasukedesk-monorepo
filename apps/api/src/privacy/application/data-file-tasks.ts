import type { ScheduleTask, Scheduler } from '../../shared/application/scheduler.js';
import { storedFileOf } from '../domain/data-file.js';
import type { PersonalDataRequestSnapshot } from '../domain/personal-data-request.js';

/** The scheduled tasks of the file of a request (ADR-0191 §3): one writes it and the other deletes it. */
export const PREPARE_DATA_FILE_TASK = 'privacy.prepare-data-file';
export const DELETE_DATA_FILE_TASK = 'privacy.delete-data-file';

/** Far more than the longest one takes, its tries included: a runner that dies in the last of them says nothing, and the file would be «being prepared» for ever. */
const GIVEN_UP_AFTER_MS = 6 * 60 * 60 * 1000;

/** With its time in the key: one that has to go now does not wait for the end that was planned. */
const taskOf = (type: string, requestId: string, fileId: string, runAt: Date): ScheduleTask => ({ type, payload: { requestId, fileId }, runAt, dedupeKey: `${type}:${fileId}:${runAt.toISOString()}` });

export const preparationOf = (requestId: string, fileId: string, now: Date): ScheduleTask => taskOf(PREPARE_DATA_FILE_TASK, requestId, fileId, now);
export const deletionOf = (requestId: string, fileId: string, at: Date): ScheduleTask => taskOf(DELETE_DATA_FILE_TASK, requestId, fileId, at);

/** The same one that deletes it: what it does depends on how the file is by then. */
export const givingUpOf = (requestId: string, fileId: string, asked: Date): ScheduleTask => deletionOf(requestId, fileId, new Date(asked.getTime() + GIVEN_UP_AFTER_MS));

/** Whatever takes the place of a file, or closes its request, leaves the one before in the store: it goes now. */
export async function planDeletionOfReplaced(scheduler: Pick<Scheduler, 'schedule'>, before: PersonalDataRequestSnapshot, after: PersonalDataRequestSnapshot, now: Date): Promise<void> {
  const fileId = storedFileOf(before.disclosure);
  if (fileId !== null && fileId !== storedFileOf(after.disclosure)) await scheduler.schedule(deletionOf(after.id, fileId, now));
}
