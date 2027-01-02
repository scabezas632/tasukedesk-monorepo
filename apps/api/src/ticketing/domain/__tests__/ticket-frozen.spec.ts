import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { TicketNumber } from '../ticket-number.js';
import { Ticket } from '../ticket.js';
import type { TicketState } from '../ticket-vocabulary.js';
import type { OpenTicketInput, TicketContactSnapshot, TicketSnapshot } from '../ticket.js';

const [PRODUCT, TEAM, STATUS, OTHER, CONTACT, MESSAGE, NOTE] = ['aa', 'b1', 'c1', 'c2', 'cc', 'd1', 'd2'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string, string, string];
const NOW = new Date('2027-01-10T12:00:00.000Z');
const FROZEN_AT = new Date('2027-01-09T12:00:00.000Z');
const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const { NEW, OPEN, WAITING_CUSTOMER, SOLVED, CLOSED } = StatusCategory;

const jane: TicketContactSnapshot = { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null };
const input: OpenTicketInput = {
  number: expectOk(TicketNumber.of('IBU', 7)),
  productId: PRODUCT,
  ownerTeamId: TEAM,
  statusId: STATUS,
  workflowVersion: 2,
  source: 'WEB',
  contactId: CONTACT,
  contact: jane,
  firstMessageId: MESSAGE,
  firstMessageBody: 'Help',
};
const opened = expectOk(Ticket.open(input, ctx)).toSnapshot();
const inStatus = (statusCategory: StatusCategory): TicketState => ({ type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 2 });
const ticket = (override: Partial<TicketSnapshot> = {}): Ticket => Ticket.fromSnapshot({ ...opened, version: 1, state: inStatus(SOLVED), frozenAt: FROZEN_AT, ...override });
const thawed = (override: Partial<TicketSnapshot> = {}): Ticket => ticket({ frozenAt: null, ...override });
const refused = (code = 'TICKET_NOT_MODIFIABLE') => expect.objectContaining({ code, reason: 'FROZEN' }) as unknown;

/** ADR-0191 §5: its person asked that their data are not used. Nobody acts on it, and it is as it was once they are not frozen any more. */
describe('a frozen ticket', () => {
  it('says so, and any other one does not', () => {
    expect(ticket().frozen).toBe(true);
    expect(thawed().frozen).toBe(false);
    expect(Ticket.fromSnapshot({ ...opened }).frozen).toBe(false);
    expect(ticket().toSnapshot().frozenAt).toEqual(FROZEN_AT);
  });

  it.each<[string, (frozen: Ticket) => { isErr(): boolean; unwrapErr(): unknown }]>([
    ['a message', (frozen) => frozen.acceptMessage(SOLVED, ctx)],
    ['a reply', (frozen) => frozen.ensureRepliable(SOLVED)],
    ['an assignee', (frozen) => frozen.assign(TEAM, SOLVED, ctx)],
    ['another subject', (frozen) => frozen.changeSubject('Another', SOLVED, ctx)],
    ['another priority', (frozen) => frozen.changePriority('HIGH', SOLVED, ctx)],
    ['another value in its fields', (frozen) => frozen.changeCustomFields([], SOLVED, ctx)],
    ['another company', (frozen) => frozen.changeContactCompany(TEAM, SOLVED, ctx)],
    ['a tag', (frozen) => frozen.changeTags({ add: [OTHER], remove: [] }, ctx)],
    ['another status', (frozen) => frozen.transitionTo({ statusId: OTHER, statusCategory: CLOSED }, ctx)],
    ['its reopening', (frozen) => frozen.reopen({ statusId: OTHER, statusCategory: OPEN }, { messageId: MESSAGE }, ctx)],
  ])('refuses %s', (_name, change) => {
    const frozen = ticket();
    const result = change(frozen);
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toEqual(refused());
    expect(frozen.peekEvents()).toEqual([]);
    expect(change(thawed()).isErr()).toBe(false);
  });

  it('refuses what is done with an open one', () => {
    expect(ticket({ state: inStatus(NEW) }).discard('SPAM', ctx).unwrapErr()).toEqual(refused('TICKET_NOT_DISCARDABLE'));
    expect(thawed({ state: inStatus(NEW) }).discard('SPAM', ctx).isOk()).toBe(true);
    expect(ticket({ state: inStatus(OPEN) }).movable().unwrapErr()).toEqual(refused('TICKET_NOT_MOVABLE'));
    expect(thawed({ state: inStatus(OPEN) }).movable().isOk()).toBe(true);
    const inTriage = { state: { type: 'PENDING_TRIAGE' } as const, productId: null, ownerTeamId: null };
    const target = { productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 2 };
    expect(ticket(inTriage).triage(target, ctx).unwrapErr()).toEqual(refused());
    expect(thawed(inTriage).triage(target, ctx).isOk()).toBe(true);
    expect(ticket(inTriage).acceptMessage(undefined, ctx).unwrapErr()).toEqual(refused());
  });

  it('is not refreshed by a new import', () => {
    const refresh = (one: Ticket) => one.refreshImport({ status: { statusId: OTHER, statusCategory: OPEN }, priority: 'HIGH', subject: 'Another', statusChangedAt: NOW, addedMessages: 0, lastMessageAt: NOW }, ctx);
    expect(refresh(ticket({ importedFrom: 'ZENDESK' })).unwrapErr()).toEqual(refused());
    expect(refresh(thawed({ importedFrom: 'ZENDESK' })).isOk()).toBe(true);
  });

  it('is not given back to the workflow once discarded', () => {
    const discarded: TicketState = { type: 'DISCARDED', reason: 'SPAM', discardedAt: FROZEN_AT, previous: { statusId: STATUS, statusCategory: NEW, workflowVersion: 2 } };
    expect(ticket({ state: discarded }).restorable(ctx).unwrapErr()).toEqual(refused('TICKET_NOT_RESTORABLE'));
    expect(thawed({ state: discarded }).restorable(ctx).isOk()).toBe(true);
  });

  /** They say nothing of the person, and the ticket would be wrong once it is not frozen any more. */
  describe('still follows what the system does', () => {
    it('with its escalations, a new version of the workflow and its clocks', () => {
      const frozen = ticket({ state: inStatus(OPEN) });
      expect(expectOk(frozen.moveForEscalations({ statusId: OTHER, statusCategory: StatusCategory.ON_HOLD }, ctx))).toBe(true);
      expect(expectOk(frozen.adoptWorkflowVersion({ toVersion: 3, migrationId: NOTE }, ctx))).toEqual({ versionChanged: true, statusChanged: false });
      expect(frozen.toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: OTHER, statusCategory: StatusCategory.ON_HOLD, workflowVersion: 3 });
      expect(frozen.frozen).toBe(true);
    });

    it('with who left the organization, and never with who works here', () => {
      const held = { state: inStatus(OPEN), assigneeId: TEAM };
      const agent = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: OTHER, tenantAdmin: false, memberships: [], teamIds: [] } });
      expect(ticket(held).unassign(OPEN, agent).unwrapErr()).toEqual(refused());
      const frozen = ticket(held);
      expectOk(frozen.unassign(OPEN, ctx));
      expect(frozen.assigneeId).toBeNull();
      expect(ticket({ ...held, state: inStatus(CLOSED) }).unassign(CLOSED, ctx).isErr()).toBe(true);
    });

    it('with a reply that had already left', () => {
      const frozen = ticket();
      expect(frozen.replyDelivered(NOW, SOLVED)).toBe(true);
      expect(frozen.toSnapshot()).toMatchObject({ firstResponseAt: NOW, messageCount: 2 });
      const waiting = ticket({ state: inStatus(OPEN) });
      expect(expectOk(waiting.awaitCustomer({ statusId: OTHER, statusCategory: WAITING_CUSTOMER }, { deliveredAt: NOW, customerWroteSince: false }, ctx))).toBe(true);
    });
  });

  it('that was erased is an erased one', () => {
    expect(ticket({ erasedAt: NOW }).acceptMessage(SOLVED, ctx).unwrapErr()).toEqual(expect.objectContaining({ reason: 'ERASED' }));
  });
});

/** ADR-0191 §5: the person accepts that an open one goes on, or opens another: it is frozen when it ends, in that very change, so that nothing sees it in between. */
describe('a ticket that is frozen when it ends', () => {
  const going = (override: Partial<TicketSnapshot> = {}): Ticket => thawed({ state: inStatus(OPEN), freezesAtEnd: true, ...override });

  it.each([
    ['solved', (one: Ticket) => expectOk(one.transitionTo({ statusId: OTHER, statusCategory: SOLVED }, ctx))],
    ['closed', (one: Ticket) => expectOk(one.transitionTo({ statusId: OTHER, statusCategory: CLOSED }, ctx))],
  ])('goes on until it is %s', (_name, end) => {
    const one = going();
    expect(one.frozen).toBe(false);
    expectOk(one.transitionTo({ statusId: OTHER, statusCategory: WAITING_CUSTOMER }, ctx));
    expect(one.toSnapshot()).toMatchObject({ freezesAtEnd: true });
    expect(one.frozen).toBe(false);
    const ending = going();
    end(ending);
    expect(ending.toSnapshot()).toMatchObject({ frozenAt: NOW, freezesAtEnd: false });
    expect(ending.frozen).toBe(true);
  });

  it('is frozen too when it is discarded, or moved to another product, where the new one goes on', () => {
    const discarded = going({ state: inStatus(NEW) });
    expectOk(discarded.discard('NOT_SUPPORT', ctx));
    expect(discarded.frozen).toBe(true);
    const moving = going();
    const moved = expectOk(Ticket.openMovedFrom(moving, { number: input.number, productId: OTHER, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, firstMessageId: MESSAGE, messageCount: 1, fromNoteId: MESSAGE, toNoteId: NOTE }, ctx));
    expectOk(moving.markMovedTo(moved.id, ctx));
    expect(moving.frozen).toBe(true);
    expect(moved.toSnapshot()).toMatchObject({ freezesAtEnd: true });
    expect(moved.frozen).toBe(false);
  });

  it('is frozen when another import brings its end, and not before', () => {
    const imported = going({ importedFrom: 'ZENDESK' });
    const refresh = (statusId: string, statusCategory: StatusCategory) =>
      expectOk(imported.refreshImport({ status: { statusId, statusCategory }, priority: 'HIGH', subject: 'Another', statusChangedAt: NOW, addedMessages: 0, lastMessageAt: NOW }, ctx));
    refresh(STATUS, WAITING_CUSTOMER);
    expect(imported.toSnapshot()).toMatchObject({ freezesAtEnd: true });
    expect(imported.frozen).toBe(false);
    refresh(OTHER, SOLVED);
    expect(imported.toSnapshot()).toMatchObject({ frozenAt: NOW, freezesAtEnd: false });
  });

  it('is what somebody frozen opens, by any way, and what is opened from one of theirs', () => {
    const frozen: TicketContactSnapshot = { ...jane, frozen: true };
    const one = expectOk(Ticket.open({ ...input, contact: frozen }, ctx));
    expect(one.toSnapshot()).toMatchObject({ freezesAtEnd: true, contact: jane });
    expect(one.toSnapshot().contact).not.toHaveProperty('frozen');
    expect(one.frozen).toBe(false);
    expect(expectOk(Ticket.open({ ...input, freezesAtEnd: true }, ctx)).toSnapshot().freezesAtEnd).toBe(true); // an internal request: its contact is the agent who asks
    expect(expectOk(Ticket.openInTriage({ number: expectOk(TicketNumber.of('TRI', 1)), source: 'EMAIL', contactId: CONTACT, contact: frozen, firstMessageId: MESSAGE, firstMessageBody: 'Help' }, ctx)).toSnapshot().freezesAtEnd).toBe(true);
    expect(opened.freezesAtEnd ?? false).toBe(false);
  });

  it('is frozen from the start when the import brings it ended', () => {
    const imported = (statusCategory: StatusCategory, contact: TicketContactSnapshot) =>
      expectOk(
        Ticket.import(
          {
            number: input.number,
            productId: PRODUCT,
            ownerTeamId: TEAM,
            status: { statusId: STATUS, statusCategory },
            workflowVersion: 1,
            importedFrom: 'ZENDESK',
            externalId: '1',
            contactId: CONTACT,
            contact,
            createdAt: FROZEN_AT,
            statusChangedAt: FROZEN_AT,
            lastMessageAt: FROZEN_AT,
            messageCount: 1,
            firstMessageBody: 'Help',
          },
          ctx,
        ),
      );
    expect(imported(SOLVED, { ...jane, frozen: true }).frozen).toBe(true);
    expect(imported(OPEN, { ...jane, frozen: true }).toSnapshot()).toMatchObject({ freezesAtEnd: true });
    expect(imported(OPEN, { ...jane, frozen: true }).frozen).toBe(false);
    expect(imported(SOLVED, jane).frozen).toBe(false);
  });
});
