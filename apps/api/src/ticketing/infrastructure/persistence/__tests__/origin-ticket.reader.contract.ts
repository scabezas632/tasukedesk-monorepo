import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { OriginTicketReader } from '../../../application/ports/origin-ticket.reader.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../../../domain/ticket-dependency.repository.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

const IMP = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ACME = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const EMAIL = 'jane.canary@acme.example.com';

export interface OriginTicketReaderHarness {
  readonly reader: OriginTicketReader;
  readonly tickets: TicketRepository;
  readonly dependencies: TicketDependencyRepository;
  reset(): Promise<void>;
}

/** ADR-0147 §2: where a ticket came from, by its dependency or by the ticket it was moved or split from. */
export function originTicketReaderContract(make: () => Promise<OriginTicketReaderHarness>): void {
  describe('originsOf', () => {
    const ids = new FakeIdGenerator();
    const ctx = () =>
      contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] } }));
    let h: OriginTicketReaderHarness;
    let sequence = 0;

    beforeEach(async () => {
      h = await make();
      await h.reset();
    });

    const seed = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
      sequence += 1;
      const context = ctx();
      const opened = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('IMP', sequence)),
            productId: IMP,
            ownerTeamId: TEAM,
            statusId: STATUS,
            workflowVersion: 1,
            source: 'EMAIL',
            contactId: JANE,
            contact: { displayName: 'Jane Doe', email: EMAIL, companyId: ACME },
            firstMessageId: context.nextId(),
            firstMessageBody: 'My invoice is wrong',
          },
          context,
        ),
      );
      const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, ...override };
      expectOk(await h.tickets.save(Ticket.fromSnapshot(snapshot)));
      return snapshot.id;
    };
    const depend = async (originTicketId: string, dependentTicketId: string): Promise<void> => {
      expectOk(await h.dependencies.save(expectOk(TicketDependency.open({ originTicketId, originProductId: IMP, dependentTicketId, dependentProductId: TI, openedBy: AGENT }, ctx()))));
    };

    it('answers the ticket an internal request was opened from, with its customer and never their address', async () => {
      const origin = await seed();
      const request = await seed({ source: 'INTERNAL', productId: TI });
      await depend(origin, request);
      const found = await h.reader.originsOf([request]);
      expect([...found]).toEqual([[request, { ticketId: origin, source: 'EMAIL', productId: IMP, contact: { contactId: JANE, displayName: 'Jane Doe', companyId: ACME } }]]);
      expect(JSON.stringify([...found])).not.toContain(EMAIL);
    });

    it('answers the ticket a moved request came from, when no dependency names it', async () => {
      const request = await seed({ source: 'INTERNAL', productId: TI });
      const moved = await seed({ source: 'INTERNAL', productId: TI, origin: { kind: 'MOVE', ticketId: request } });
      const found = await h.reader.originsOf([moved]);
      expect([found.get(moved)?.ticketId, found.get(moved)?.source]).toEqual([request, 'INTERNAL']);
    });

    it('prefers the dependency to the link, answers several tickets at once, and leaves out the ones that came from none', async () => {
      const [origin, other, company] = [await seed(), await seed(), await seed({ contact: { displayName: 'No Company', email: EMAIL, companyId: null } })];
      const both = await seed({ source: 'INTERNAL', origin: { kind: 'MOVE', ticketId: other } });
      const second = await seed({ source: 'INTERNAL' });
      const alone = await seed({ source: 'INTERNAL' });
      await depend(origin, both);
      await depend(company, second);
      const found = await h.reader.originsOf([both, second, alone]);
      expect([found.size, found.get(both)?.ticketId, found.get(second)?.contact.companyId, found.has(alone)]).toEqual([2, origin, null, false]);
    });

    it('answers nothing of a ticket of another organization, by its dependency or by its link', async () => {
      const origin = await seed();
      const request = await seed({ source: 'INTERNAL', productId: TI });
      const moved = await seed({ source: 'INTERNAL', productId: TI, origin: { kind: 'MOVE', ticketId: request } });
      await depend(origin, request);
      expect((await h.reader.originsOf([request, moved])).size).toBe(2);
      expect((await inTenant(OTHER_TENANT_ID, () => h.reader.originsOf([request, moved]))).size).toBe(0);
    });

    it('answers nothing for no tickets', async () => {
      expect((await h.reader.originsOf([])).size).toBe(0);
    });
  });
}
