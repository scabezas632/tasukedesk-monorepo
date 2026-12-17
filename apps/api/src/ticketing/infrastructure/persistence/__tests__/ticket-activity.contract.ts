import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TicketActivityStore } from '../../../application/ports/ticket-activity.store.js';
import type { TicketActivityEntry, TicketActivityFact } from '../../../application/ticket-activity.js';

const hex = (n: number): string => n.toString(16).padStart(2, '0');
export const activityTicket = (n: number): string => `00000000-0000-7000-8000-0000000001${hex(n)}`;
export const activityEvent = (n: number): string => `00000000-0000-7000-8000-0000000002${hex(n)}`;
const escalation = (n: number): string => `00000000-0000-7000-8000-0000000003${hex(n)}`;
const TEAM = '00000000-0000-7000-8000-0000000004a1';
const AGENT = '00000000-0000-7000-8000-0000000005a1';
const AT = new Date('2026-10-18T16:40:00.000Z');
const minutes = (n: number): Date => new Date(AT.getTime() + n * 60_000);

export const activityEntry = (n: number, overrides: Partial<TicketActivityEntry> = {}): TicketActivityEntry => ({
  ticketId: activityTicket(1),
  eventId: activityEvent(n),
  occurredAt: minutes(n),
  actor: { type: 'AGENT', id: AGENT },
  fact: { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'HIGH' },
  ...overrides,
});
const linked = (n: number, escalationN: number): TicketActivityFact => ({ type: 'TICKET_LINKED', escalationId: escalation(escalationN), teamId: TEAM });

/** The same suite for the in-memory store and the Mongo one (tdd-workflow): what the projection and the query rely on. */
export function ticketActivityStoreContract(make: () => Promise<{ readonly store: TicketActivityStore; readonly reset: () => Promise<void> }>): void {
  let store: TicketActivityStore;
  const page = (criteria: Partial<Parameters<TicketActivityStore['page']>[0]> = {}) => store.page({ ticketId: activityTicket(1), limit: 50, escalationIds: [], ...criteria });

  beforeEach(async () => {
    const made = await make();
    await made.reset();
    store = made.store;
  });

  it('stores lines of every shape and reads them back as they were written', async () => {
    const lines: TicketActivityEntry[] = [
      activityEntry(1, { fact: { type: 'TICKET_OPENED', source: 'EMAIL', contactId: AGENT, originKind: 'SPLIT', originTicketId: activityTicket(9) }, actor: { type: 'CONTACT', id: AGENT } }),
      activityEntry(2, { fact: { type: 'SUBJECT_CHANGED' } }),
      activityEntry(3, { fact: { type: 'SLA_BREACHED', clock: 'RESOLUTION', targetMinutes: 1620 }, actor: { type: 'SYSTEM', id: null } }),
      activityEntry(4, { fact: { type: 'ESCALATION_REDIRECTED', escalationId: escalation(1), teamId: TEAM, fromTeamId: AGENT } }),
      activityEntry(5, { fact: { type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: null }, actor: { type: 'SYSTEM', id: null } }),
      // ADR-0157 §6: the file and its name, with the assistant it left through.
      activityEntry(6, { fact: { type: 'ATTACHMENT_OBTAINED', attachmentId: AGENT, fileName: 'crash-log.txt' }, actor: { type: 'AGENT', id: AGENT, viaMcpClient: 'claude' } }),
    ];
    await store.append(lines);
    expect(await page({ escalationIds: [escalation(1)] })).toEqual([...lines].reverse());
  });

  it('keeps the MCP client of the agent on the actor of a line, and no key on a line without one (ADR-0156 §11)', async () => {
    const via = activityEntry(1, { actor: { type: 'AGENT', id: AGENT, viaMcpClient: 'chatgpt' } });
    const plain = activityEntry(2);
    await store.append([via, plain]);
    const read = await page();
    expect(read).toEqual([plain, via]);
    expect(read.map((entry) => Object.keys(entry.actor))).toEqual([['type', 'id'], ['type', 'id', 'viaMcpClient']]);
  });

  it('keeps one line per ticket and event: appending the same event again changes nothing', async () => {
    await store.append([activityEntry(1)]);
    await store.append([activityEntry(1, { fact: { type: 'SUBJECT_CHANGED' } })]);
    expect(await page()).toEqual([activityEntry(1)]);
  });

  it('keeps the line of one event on each ticket it concerns, and never mixes tickets', async () => {
    await store.append([activityEntry(1), activityEntry(1, { ticketId: activityTicket(2) }), activityEntry(2, { ticketId: activityTicket(2) })]);
    expect((await page()).map((line) => line.eventId)).toEqual([activityEvent(1)]);
    expect((await page({ ticketId: activityTicket(2) })).map((line) => line.eventId)).toEqual([activityEvent(2), activityEvent(1)]);
  });

  it('pages newest first by instant, then by event id, strictly after the position given', async () => {
    const same = minutes(5);
    await store.append([activityEntry(1), activityEntry(3), activityEntry(2), activityEntry(7, { occurredAt: same }), activityEntry(6, { occurredAt: same })]);
    expect((await page({ limit: 3 })).map((line) => line.eventId)).toEqual([activityEvent(7), activityEvent(6), activityEvent(3)]);
    expect((await page({ limit: 3, after: { occurredAt: same, eventId: activityEvent(7) } })).map((line) => line.eventId)).toEqual([activityEvent(6), activityEvent(3), activityEvent(2)]);
    expect((await page({ after: { occurredAt: minutes(2), eventId: activityEvent(2) } })).map((line) => line.eventId)).toEqual([activityEvent(1)]);
  });

  it('reads the lines of an escalation only when it is one the reader may see, and lines of no escalation always', async () => {
    await store.append([activityEntry(1), activityEntry(2, { fact: linked(2, 1) }), activityEntry(3, { fact: linked(3, 2) })]);
    expect((await page()).map((line) => line.eventId)).toEqual([activityEvent(1)]);
    expect((await page({ escalationIds: [escalation(2)] })).map((line) => line.eventId)).toEqual([activityEvent(3), activityEvent(1)]);
  });

  it('names every escalation of the history once', async () => {
    await store.append([activityEntry(1), activityEntry(2, { fact: linked(2, 1) }), activityEntry(3, { fact: linked(3, 1) }), activityEntry(4, { fact: linked(4, 2) })]);
    expect([...(await store.escalationIdsOf(activityTicket(1)))].sort()).toEqual([escalation(1), escalation(2)]);
    expect(await store.escalationIdsOf(activityTicket(2))).toEqual([]);
  });

  it('answers nothing for a value that is not an id', async () => {
    await store.append([activityEntry(1)]);
    expect(await page({ ticketId: 'not-an-id' })).toEqual([]);
    expect(await store.escalationIdsOf('not-an-id')).toEqual([]);
  });

  it('reads nothing for a limit below one, never the whole history', async () => {
    await store.append([activityEntry(1), activityEntry(2), activityEntry(3)]);
    expect(await page({ limit: 0 })).toEqual([]);
    expect(await page({ limit: -2 })).toEqual([]);
    expect(await page({ limit: 1.5 })).toEqual([]);
  });

  it('takes an id in any letter case as the same id, and answers it in its canonical lowercase', async () => {
    const upper = (id: string): string => id.toUpperCase();
    const ticketId = activityTicket(0xab);
    const first = activityEntry(0xcd, { ticketId });
    const second = activityEntry(0xce, { ticketId, fact: linked(0xce, 0xef) });
    await store.append([{ ...first, ticketId: upper(ticketId), eventId: upper(first.eventId) }, second]);
    expect(await page({ ticketId: upper(ticketId), escalationIds: [upper(escalation(0xef))] })).toEqual([second, first]);
    expect(await page({ ticketId, after: { occurredAt: second.occurredAt, eventId: upper(second.eventId) } })).toEqual([first]);
    expect(await store.escalationIdsOf(upper(ticketId))).toEqual([escalation(0xef)]);
  });

  it('keeps each tenant apart (ADR-0030)', async () => {
    await store.append([activityEntry(1)]);
    await inTenant(OTHER_TENANT_ID, () => store.append([activityEntry(2)]));
    expect((await page()).map((line) => line.eventId)).toEqual([activityEvent(1)]);
    expect((await inTenant(OTHER_TENANT_ID, () => page())).map((line) => line.eventId)).toEqual([activityEvent(2)]);
  });
}
