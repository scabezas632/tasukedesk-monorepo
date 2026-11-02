import { productsTagEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK, REFRESH_COMPANY_TAGS_TASK, refreshCompanyTagsFollowUpOf, refreshCompanyTagsTaskOf } from '../../application/refresh-ticket-company-tags.js';
import type { RefreshTicketCompanyTags } from '../../application/refresh-ticket-company-tags.js';

const COMPANY_TAGS_CHANGED = 'products.company-tags-changed';
/** What gives a ticket its company (ADR-0041) or its product (opened, imported, triaged): each may change the tags its company has in it. */
const TICKET_EVENTS = ['ticketing.ticket-company-changed', 'ticketing.ticket-opened', 'ticketing.ticket-imported', 'ticketing.ticket-triaged'] as const;
type TicketEvent = (typeof TICKET_EVENTS)[number];
const isTicketEvent = (type: string): type is TicketEvent => (TICKET_EVENTS as readonly string[]).includes(type);

/**
 * ADR-0091 §4: keeps the inbox's read field `companyTagIds` from the outbox. A ticket that changed company, or got a product (opened, imported, triaged), is refreshed alone,
 * here. A change of a company's tags in a product schedules the walk of that company's tickets instead: this handler runs inside the inbox transaction, where a walk would be
 * one long transaction however it is paged (a nested unit of work joins). Scheduling joins that transaction, so a redelivered event schedules it once. Each refresh reads the
 * current state (never the set the event carried), so a repeated, late or out-of-order event converges. A payload that breaks its contract fails for good without being
 * echoed; a fault of the store is thrown so that the dispatcher retries.
 */
export class TicketCompanyTagsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-company-tags';
  readonly eventTypes = [COMPANY_TAGS_CHANGED, ...TICKET_EVENTS] as const;

  constructor(
    private readonly refresh: RefreshTicketCompanyTags,
    private readonly scheduler: Scheduler,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type === COMPANY_TAGS_CHANGED) {
      const parsed = productsTagEventSchemas[COMPANY_TAGS_CHANGED].safeParse(event.payload);
      if (!parsed.success) throw new PermanentHandlerError(`The payload of ${COMPANY_TAGS_CHANGED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
      const { productId, companyId } = parsed.data;
      const scheduled = await this.scheduler.schedule(refreshCompanyTagsTaskOf(productId, companyId, event.occurredAt));
      // The task of the company was already there, maybe running past its last read of the tags: a follow-up covers this change.
      if (!scheduled.created) await this.scheduler.schedule(refreshCompanyTagsFollowUpOf(productId, companyId, event.occurredAt));
      return;
    }
    if (!isTicketEvent(event.type)) return;
    const parsed = ticketingEventSchemas[event.type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    // A ticket opened in triage has no product, so no company tags: there is nothing to read until it is triaged.
    if (event.type === 'ticketing.ticket-opened' && parsed.data.productId === null) return;
    await this.refresh.ofTicket(parsed.data.ticketId);
  }
}

/**
 * The scheduler's handler of `ticketing.refresh-company-tags`: it walks the tickets of the company of the task, in the task's tenant, outside any transaction. A failed run
 * is retried with the default policy; the pages it committed stay, and the next run walks again from the first (idempotent). A run that did not finish (the tags kept
 * changing) runs again at once as the same task. A payload that is not exactly `{ productId, companyId }` fails for good and is never echoed.
 */
export class RefreshCompanyTagsTaskHandler implements ScheduledTaskHandler {
  readonly type = REFRESH_COMPANY_TAGS_TASK;

  constructor(
    private readonly refresh: RefreshTicketCompanyTags,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { productId, companyId } = companyOf(run);
    const { complete } = await this.refresh.ofCompany(productId, companyId);
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(this.clock.now());
  }
}

/** How long a follow-up waits before it looks again for the company's task it must outlive. A wait spends no attempt. */
export const COMPANY_TAGS_FOLLOW_UP_WAIT_MS = 5000;

/**
 * The scheduler's handler of `ticketing.refresh-company-tags-follow-up`: it never walks. While the company's task is pending or running it waits (deferred, no attempt spent),
 * and once that one is gone it schedules a fresh one and completes, so a change deduplicated against both tasks is never lost.
 */
export class RefreshCompanyTagsFollowUpTaskHandler implements ScheduledTaskHandler {
  readonly type = REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { productId, companyId } = companyOf(run);
    const now = this.clock.now();
    const { created } = await this.scheduler.schedule(refreshCompanyTagsTaskOf(productId, companyId, now));
    return created ? TaskOutcome.completed() : TaskOutcome.deferred(new Date(now.getTime() + COMPANY_TAGS_FOLLOW_UP_WAIT_MS));
  }
}

/** The company of a task. A payload that is not exactly `{ productId, companyId }` is a task this code never schedules: it fails for good, never echoed. */
function companyOf(run: ScheduledTaskRun): { readonly productId: string; readonly companyId: string } {
  const { productId: rawProduct, companyId: rawCompany } = run.payload;
  const productId = typeof rawProduct === 'string' ? canonicalUuid(rawProduct) : undefined;
  const companyId = typeof rawCompany === 'string' ? canonicalUuid(rawCompany) : undefined;
  if (Object.keys(run.payload).length !== 2 || productId === undefined || companyId === undefined) throw new PermanentHandlerError('A company tags task without a product id and a company id', 'INVALID_PAYLOAD');
  return { productId, companyId };
}
