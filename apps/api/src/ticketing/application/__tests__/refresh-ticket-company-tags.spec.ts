import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyTagAssignments } from '../../../../test/in-memory/in-memory-company-tag-assignments.js';
import { InMemoryTicketCompanyTagsStore } from '../../../../test/in-memory/in-memory-ticket-company-tags.store.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { RefreshTicketCompanyTags } from '../refresh-ticket-company-tags.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const GLOBEX = '00000000-0000-7000-8000-0000000000d2';
const CHURN = '00000000-0000-7000-8000-0000000000a1';
const MIGRATION = '00000000-0000-7000-8000-0000000000a2';

/** ADR-0091 §4: the read field `companyTagIds` follows the tags each ticket's company has now in the ticket's product. */
describe('RefreshTicketCompanyTags', () => {
  let tickets: InMemoryTicketRepository;
  let store: InMemoryTicketCompanyTagsStore;
  let companyTags: InMemoryCompanyTagAssignments;
  let logger: FakeAppLogger;
  let refresh: RefreshTicketCompanyTags;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  let sequence = 0;

  const seed = async (override: Partial<TicketSnapshot> & { companyId?: string | null; minutes?: number } = {}): Promise<string> => {
    const { companyId = ACME, minutes = (sequence += 1), ...rest } = override;
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence + 1000)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, createdAt: new Date(Date.UTC(2026, 5, 1, 12, minutes)), ...rest };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    store = new InMemoryTicketCompanyTagsStore(tickets);
    companyTags = new InMemoryCompanyTagAssignments();
    logger = new FakeAppLogger();
    refresh = new RefreshTicketCompanyTags(store, companyTags, new InMemoryUnitOfWork(), logger, 2); // pages of two: the walk turns pages
  });

  describe('ofCompany: a change of the tags of a company in a product', () => {
    it('writes the current tags on every ticket of that company in that product, closed and discarded included, walking pages of ids', async () => {
      const discarded = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } as const;
      const [open, closed, gone, another] = [
        await seed(),
        await seed({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } }),
        await seed({ state: discarded }),
        await seed(),
      ];
      const [globex, inB] = [await seed({ companyId: GLOBEX }), await seed({ productId: OTHER_PRODUCT })];
      await companyTags.assign(PRODUCT, ACME, [CHURN, MIGRATION]);
      await refresh.ofCompany(PRODUCT, ACME.toUpperCase());
      for (const id of [open, closed, gone, another]) expect(tickets.companyTagIdsOf(id)).toEqual([CHURN, MIGRATION]);
      expect(tickets.companyTagIdsOf(globex)).toEqual([]);
      expect(tickets.companyTagIdsOf(inB)).toEqual([]);
      expect(logger.lines()).toContainEqual(expect.objectContaining({ event: 'ticket_company_tags_refreshed', fields: { productId: PRODUCT, companyId: ACME, written: 4 } }));
    });

    it('reads the tags the company has now, never a set an event carried: a late event converges on the current set, and an empty set empties the field', async () => {
      const ticket = await seed();
      await companyTags.assign(PRODUCT, ACME, [CHURN]);
      await refresh.ofCompany(PRODUCT, ACME);
      await companyTags.assign(PRODUCT, ACME, [MIGRATION]);
      await refresh.ofCompany(PRODUCT, ACME);
      await refresh.ofCompany(PRODUCT, ACME); // the first event, handled late or again
      expect(tickets.companyTagIdsOf(ticket)).toEqual([MIGRATION]);
      await companyTags.assign(PRODUCT, ACME, []);
      await refresh.ofCompany(PRODUCT, ACME);
      expect(tickets.companyTagIdsOf(ticket)).toEqual([]);
    });

    it('ignores a product or a company that is not an id', async () => {
      await seed();
      await refresh.ofCompany('ibu', ACME);
      await refresh.ofCompany(PRODUCT, 'acme');
      expect(store.writes.size).toBe(0);
    });
  });

  describe('ofTicket: a ticket that changed company, or was opened, imported or triaged', () => {
    it('writes the tags of the company the ticket has now in its product', async () => {
      const ticket = await seed({ companyId: GLOBEX });
      await companyTags.assign(PRODUCT, ACME, [CHURN]);
      await companyTags.assign(PRODUCT, GLOBEX, [MIGRATION]);
      await companyTags.assign(OTHER_PRODUCT, GLOBEX, [CHURN]);
      await refresh.ofTicket(ticket.toUpperCase());
      expect(tickets.companyTagIdsOf(ticket)).toEqual([MIGRATION]);
    });

    it('empties the field of a ticket that has no company now, and writes nothing for one that has neither a company nor tags', async () => {
      const [unlinked, plain] = [await seed({ companyId: null }), await seed({ companyId: null })];
      tickets.setCompanyTagIds(unlinked, [CHURN]); // what it had while it had a company
      await refresh.ofTicket(unlinked);
      await refresh.ofTicket(plain);
      expect(tickets.companyTagIdsOf(unlinked)).toEqual([]);
      expect(store.writes.get(plain)).toBeUndefined();
    });

    it('writes nothing for a ticket in triage without tags, nor for a ticket that does not exist or an id that is not one', async () => {
      const triage = await seed({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
      await companyTags.assign(PRODUCT, ACME, [CHURN]);
      await refresh.ofTicket(triage);
      await refresh.ofTicket('00000000-0000-7000-8000-0000000000ff');
      await refresh.ofTicket('ticket');
      expect(store.writes.size).toBe(0);
    });
  });
});
