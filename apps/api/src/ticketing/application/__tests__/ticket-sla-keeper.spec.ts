import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketSlaKeeper } from '../ticket-sla-keeper.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const clock = new FakeClock(new Date('2026-10-15T09:00:00Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aTicket = (): Ticket =>
  expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 1)),
        productId: PRODUCT,
        ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
        statusId: '00000000-0000-7000-8000-0000000000c1',
        workflowVersion: 1,
        source: 'WEB',
        contactId: '00000000-0000-7000-8000-0000000000cc',
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: '00000000-0000-7000-8000-0000000000d1',
        firstMessageBody: 'Help',
      },
      ctx(),
    ),
  );

describe('TicketSlaKeeper (ADR-0058 §8)', () => {
  let terms: FakeSlaTermsDirectory;
  let keeper: TicketSlaKeeper;
  beforeEach(() => {
    terms = new FakeSlaTermsDirectory();
    keeper = new TicketSlaKeeper(terms, new FakeAppLogger());
  });

  it('starts the clocks of a ticket that enters a product whose SLA is on', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', targetMinutes: 1620 });
  });

  it('starts none when the product has its SLA off, or is not known', async () => {
    terms.configure(PRODUCT, slaOn({ enabled: false }));
    const off = aTicket();
    await keeper.start(off, ctx());
    expect(off.slaClocks).toBeNull();
    const unknown = aTicket();
    await new TicketSlaKeeper(new FakeSlaTermsDirectory(), new FakeAppLogger()).start(unknown, ctx());
    expect(unknown.slaClocks).toBeNull();
  });

  it('keeps the clocks with the terms in force now, and leaves alone a ticket that has none', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 30 });
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, ctx()));
    terms.configure(PRODUCT, slaOn({ enabled: false })); // turned off later: the clocks the ticket has go on
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 30 });
    const without = aTicket();
    await keeper.keep(without, ctx());
    expect(without.slaClocks).toBeNull();
  });

  it('starts clocks only for a ticket created while the SLA was on: created at or after enabledAt (ADR-0059 §1)', async () => {
    const created = aTicket().toSnapshot().createdAt;
    for (const [enabledAt, expected] of [
      [new Date(created.getTime() + 1), false],
      [null, false],
      [created, true],
    ] as const) {
      terms.configure(PRODUCT, slaOn({ enabledAt }));
      const ticket = aTicket();
      await keeper.start(ticket, ctx());
      expect(ticket.slaClocks !== null, `enabledAt ${String(enabledAt)}`).toBe(expected);
    }
  });

  it('recalculates the targets with the ones in force now on a priority change, and keeps the ones a clock started with otherwise (ADR-0059 §2)', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    const changed = slaOn({ targets: { ...slaOn().targets, NORMAL: { firstResponseMinutes: 7, resolutionMinutes: 9 } } });
    terms.configure(PRODUCT, changed);
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution.targetMinutes).toBe(1620);
    await keeper.recalculate(ticket, ctx());
    expect(ticket.slaClocks?.resolution.targetMinutes).toBe(9);
  });
});

describe('TicketSlaKeeper when the product answers no SLA for a ticket that has clocks', () => {
  it('leaves the clocks as they are and warns with ids only, so the change of the ticket goes on', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await new TicketSlaKeeper(terms, new FakeAppLogger()).start(ticket, ctx());
    const before = ticket.slaClocks;
    const logger = new FakeAppLogger();
    const lost = new TicketSlaKeeper(new FakeSlaTermsDirectory(), logger);
    await lost.keep(ticket, ctx());
    await lost.recalculate(ticket, ctx());
    expect(ticket.slaClocks).toEqual(before);
    expect(logger.warnings).toEqual([
      { event: 'ticket_sla_terms_missing', fields: { ticketId: ticket.id, productId: PRODUCT } },
      { event: 'ticket_sla_terms_missing', fields: { ticketId: ticket.id, productId: PRODUCT } },
    ]);
  });
});
