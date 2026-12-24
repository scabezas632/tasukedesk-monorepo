import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MAX_STATUS_STEPS } from '../../../application/ports/ticket-status-history.reader.js';
import type { TicketStatusHistoryReader } from '../../../application/ports/ticket-status-history.reader.js';
import type { TicketActivityStore } from '../../../application/ports/ticket-activity.store.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { activityEntry, activityTicket } from './ticket-activity.contract.js';

export interface TicketStatusHistoryWorld {
  readonly store: TicketActivityStore;
  readonly reader: TicketStatusHistoryReader;
  readonly reset: () => Promise<void>;
}

const move = { type: 'STATUS_CHANGED', fromStatusId: activityTicket(3), toStatusId: activityTicket(4), fromCategory: StatusCategory.NEW, toCategory: StatusCategory.ON_HOLD } as const;

/** The same suite for the in-memory reader and the Mongo one (ADR-0168). */
export function ticketStatusHistoryContract(make: () => Promise<TicketStatusHistoryWorld>): void {
  let world: TicketStatusHistoryWorld;

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('reads the steps of one ticket oldest first, leaving out the facts that move it nowhere', async () => {
    const lines = [
      activityEntry(4, { fact: { type: 'TICKET_DISCARDED', reason: 'SPAM', previousStatusId: null } }),
      activityEntry(1, { fact: { type: 'TICKET_OPENED', source: 'EMAIL', contactId: activityTicket(5), originKind: null, originTicketId: null } }),
      activityEntry(3, { fact: { type: 'SUBJECT_CHANGED' } }),
      activityEntry(2, { fact: move }),
      activityEntry(5, { fact: { type: 'TICKET_RESTORED', statusId: activityTicket(4) } }),
      activityEntry(6, { fact: { type: 'TICKET_TRIAGED', productId: activityTicket(6), ownerTeamId: activityTicket(7), statusId: activityTicket(4) } }),
      activityEntry(7, { fact: { type: 'TICKET_IMPORTED', importedFrom: 'ZENDESK', externalNumber: '12' } }),
      activityEntry(8, { ticketId: activityTicket(2), fact: move }),
    ];
    await world.store.append(lines);
    const steps = await world.reader.stepsOf(activityTicket(1));
    expect(steps?.map((step) => step.type)).toEqual(['OPENED', 'MOVED', 'DISCARDED', 'RESTORED', 'TRIAGED', 'IMPORTED']);
    expect(steps?.[1]).toEqual({ type: 'MOVED', at: lines[3]?.occurredAt, from: 'NEW', to: 'ON_HOLD' });
  });

  it('answers null past the bound, and nothing for another tenant or a value that is not an id', async () => {
    await world.store.append(Array.from({ length: MAX_STATUS_STEPS }, (_, n) => activityEntry(n + 1, { eventId: `00000000-0000-7000-8000-${String(n + 1).padStart(12, '0')}`, fact: move })));
    expect(await world.reader.stepsOf(activityTicket(1))).toHaveLength(MAX_STATUS_STEPS);
    await world.store.append([activityEntry(1, { eventId: '00000000-0000-7000-8000-000000009999', fact: move })]);
    expect(await world.reader.stepsOf(activityTicket(1))).toBeNull();
    expect(await inTenant(OTHER_TENANT_ID, () => world.reader.stepsOf(activityTicket(1)))).toEqual([]);
    expect(await world.reader.stepsOf('not-an-id')).toEqual([]);
  });
}
