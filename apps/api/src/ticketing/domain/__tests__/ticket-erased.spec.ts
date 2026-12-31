import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { isCanonicalUuid } from '../../../shared/kernel/uuid.js';
import { TicketNumber } from '../ticket-number.js';
import { Ticket } from '../ticket.js';
import type { TicketState } from '../ticket-vocabulary.js';
import type { TicketSnapshot } from '../ticket.js';

const [PRODUCT, TEAM, STATUS, OTHER, CONTACT, MESSAGE] = ['aa', 'b1', 'c1', 'c2', 'cc', 'd1'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string, string];
const NOW = new Date('2027-01-10T12:00:00.000Z');
const ERASED_AT = new Date('2027-01-09T12:00:00.000Z');
const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

const opened = expectOk(
  Ticket.open(
    {
      number: expectOk(TicketNumber.of('IBU', 7)),
      productId: PRODUCT,
      ownerTeamId: TEAM,
      statusId: STATUS,
      workflowVersion: 2,
      source: 'WEB',
      contactId: CONTACT,
      contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
      firstMessageId: MESSAGE,
      firstMessageBody: 'Help',
    },
    ctx,
  ),
).toSnapshot();
const solved: TicketState = { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.SOLVED, workflowVersion: 2 };
const ticket = (override: Partial<TicketSnapshot> = {}): Ticket => Ticket.fromSnapshot({ ...opened, version: 1, state: solved, erasedAt: ERASED_AT, ...override });
const refused = expect.objectContaining({ code: 'TICKET_NOT_MODIFIABLE', reason: 'ERASED' }) as unknown;

/** ADR-0191 §4: a ticket whose person was erased keeps its figures and takes nothing else. */
describe('an erased ticket', () => {
  it('says so, and any other one does not', () => {
    expect(ticket().erased).toBe(true);
    expect(ticket({ erasedAt: null }).erased).toBe(false);
    const before: TicketSnapshot = { ...ticket().toSnapshot() };
    delete (before as { erasedAt?: unknown }).erasedAt;
    expect(Ticket.fromSnapshot(before).erased).toBe(false); // stored before ADR-0191
    expect(ticket().toSnapshot().erasedAt).toEqual(ERASED_AT);
  });

  const { SOLVED, OPEN, CLOSED } = StatusCategory;
  it.each<[string, (erased: Ticket) => { isErr(): boolean; unwrapErr(): unknown }]>([
    ['a message', (erased) => erased.acceptMessage(SOLVED, ctx)],
    ['a reply', (erased) => erased.ensureRepliable(SOLVED)],
    ['an assignee', (erased) => erased.assign(TEAM, SOLVED, ctx)],
    ['another subject', (erased) => erased.changeSubject('Jane Doe', SOLVED, ctx)],
    ['another value in its fields', (erased) => erased.changeCustomFields([], SOLVED, ctx)],
    ['another company', (erased) => erased.changeContactCompany(TEAM, SOLVED, ctx)],
    ['a tag', (erased) => erased.changeTags({ add: [OTHER], remove: [] }, ctx)],
    ['another status', (erased) => erased.transitionTo({ statusId: OTHER, statusCategory: CLOSED }, ctx)],
    ['its reopening', (erased) => erased.reopen({ statusId: OTHER, statusCategory: OPEN }, { messageId: MESSAGE }, ctx)],
    ['another version of the workflow', (erased) => erased.adoptWorkflowVersion({ toVersion: 3, migrationId: OTHER }, ctx)],
  ])('refuses %s', (_name, change) => {
    const erased = ticket();
    const result = change(erased);
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toEqual(refused);
    expect(erased.peekEvents()).toEqual([]);
    expect(change(ticket({ erasedAt: null })).isErr()).toBe(false); // the same change, on the same ticket with its person
  });

  it('is not refreshed by a new import', () => {
    const imported = ticket({ importedFrom: 'ZENDESK' });
    const refreshed = imported.refreshImport({ status: { statusId: OTHER, statusCategory: OPEN }, priority: 'HIGH', subject: 'Jane Doe', statusChangedAt: NOW, addedMessages: 0, lastMessageAt: NOW }, ctx);
    expect(refreshed.unwrapErr()).toEqual(refused);
  });

  it('is not given back to the workflow once discarded', () => {
    const discarded: TicketState = { type: 'DISCARDED', reason: 'SPAM', discardedAt: ERASED_AT, previous: { statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 } };
    expect(ticket({ state: discarded }).restorable(ctx).unwrapErr()).toEqual(expect.objectContaining({ code: 'TICKET_NOT_RESTORABLE', reason: 'ERASED' }));
    expect(ticket({ state: discarded, erasedAt: null }).restorable(ctx).isOk()).toBe(true);
  });
});

describe('the erased person', () => {
  it('is one for everybody, with an address nobody can have', () => {
    expect(isCanonicalUuid(ERASED_PERSON.id)).toBe(true);
    expect(ERASED_PERSON.email.endsWith('.invalid')).toBe(true); // RFC 2606: it can never be anybody's
  });
});
