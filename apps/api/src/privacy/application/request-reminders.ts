import type { Scheduler } from '../../shared/application/scheduler.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { reminderDaysOf } from '../domain/deadline.js';
import type { RequestDay } from '../domain/deadline.js';
import type { PersonalDataRequest } from '../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import type { PrivacyNotifier } from './ports/privacy.notifier.js';
import type { PrivacyOfficers } from './ports/privacy-officers.js';

/** The scheduled task of one reminder of a request (ADR-0191 §1). */
export const REQUEST_REMINDER_TASK = 'privacy.request-reminder';
/** Noon in UTC: the morning in America and the early afternoon in Europe, so the day still lies ahead. */
const reminderAt = (day: RequestDay): Date => new Date(`${day}T12:00:00.000Z`);

/**
 * Plans the reminders of a request that was just saved, in the same unit of work. The ones of a deadline that moved stay, and say nothing when they run. A day that passed has none:
 * whoever writes the request down is looking at it.
 */
export async function planReminders(scheduler: Pick<Scheduler, 'schedule'>, { id: requestId, dueOn }: PersonalDataRequest, now: Date): Promise<void> {
  for (const { daysLeft, day } of reminderDaysOf(dueOn)) {
    const runAt = reminderAt(day);
    if (runAt <= now) continue;
    await scheduler.schedule({ type: REQUEST_REMINDER_TASK, payload: { requestId, dueOn, daysLeft }, runAt, dedupeKey: `${REQUEST_REMINDER_TASK}:${requestId}:${dueOn}:${String(daysLeft)}` });
  }
}

export interface RemindOfRequestCommand {
  readonly tenantId: TenantId;
  /** Whoever is told is told once by each task, however many times it runs. */
  readonly taskId: string;
  readonly requestId: string;
  /** The deadline the task was planned for. */
  readonly dueOn: RequestDay;
}

export interface RemindOfRequestDeps {
  readonly requests: Pick<PersonalDataRequestRepository, 'findById'>;
  readonly officers: PrivacyOfficers;
  readonly notifier: Pick<PrivacyNotifier, 'remind'>;
}

/** Tells every officer that a request is about to be due. It says nothing of one that closed, nor of a deadline it no longer has. */
export class RemindOfRequest {
  constructor(private readonly deps: RemindOfRequestDeps) {}

  async execute({ tenantId, taskId, requestId, dueOn }: RemindOfRequestCommand): Promise<void> {
    const found = await this.deps.requests.findById(requestId);
    if (found.isNone()) return;
    const request = found.unwrap();
    if (request.isClosed || request.dueOn !== dueOn) return;
    await this.deps.notifier.remind({ tenantId, taskId, requestId, number: request.number, dueOn, recipientIds: await this.deps.officers.officerIds() });
  }
}
