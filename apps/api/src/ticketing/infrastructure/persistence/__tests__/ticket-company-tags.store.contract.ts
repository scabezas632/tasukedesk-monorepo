import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { TicketCompanyTagsStore } from '../../../application/ports/ticket-company-tags.store.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

export interface TicketCompanyTagsStoreWorld {
  readonly store: TicketCompanyTagsStore;
  readonly tickets: TicketRepository;
  reset(): Promise<void>;
  /** The read field of a ticket as stored. */
  companyTagIdsOf(ticketId: string): Promise<readonly string[]>;
}

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
export const TEAM = '00000000-0000-7000-8000-0000000000b1';
export const STATUS = '00000000-0000-7000-8000-0000000000c1';
export const ACME = '00000000-0000-7000-8000-0000000000d1';
export const GLOBEX = '00000000-0000-7000-8000-0000000000d2';
export const CHURN = '00000000-0000-7000-8000-0000000000a1';
export const MIGRATION = '00000000-0000-7000-8000-0000000000a2';

/** Ids far from the constants above, unique in the run. */
let counter = 0x100000;
const ids = { next: (): string => `00000000-0000-7000-8000-${(counter += 1).toString(16).padStart(12, '0')}` };

/** Stores a ticket of the product with a company (ACME unless told), created `minutes` after a fixed instant. */
export async function seedTicket(tickets: TicketRepository, sequence: number, override: Partial<TicketSnapshot> & { companyId?: string | null; minutes?: number } = {}): Promise<string> {
  const { companyId = ACME, minutes = sequence, ...rest } = override;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const opened = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', sequence)),
        productId: PRODUCT,
        ownerTeamId: TEAM,
        statusId: STATUS,
        workflowVersion: 1,
        source: 'API',
        contactId: '00000000-0000-7000-8000-0000000000c9',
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
}

/** The suite both the in-memory and the Mongo store of the read field `companyTagIds` must pass (ADR-0091 §4). */
export function ticketCompanyTagsStoreContract(make: () => Promise<TicketCompanyTagsStoreWorld>): void {
  let world: TicketCompanyTagsStoreWorld;
  let sequence = 0;
  const seed = (override: Parameters<typeof seedTicket>[2] = {}): Promise<string> => seedTicket(world.tickets, (sequence += 1), override);
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('TicketCompanyTagsStore contract', () => {
    it('reads the product, the company and the read field of a ticket; none for one that does not exist or an id that is not one', async () => {
      const [acme, none] = [await seed(), await seed({ companyId: null })];
      expect((await world.store.stateOf(acme.toUpperCase())).unwrap()).toEqual({ productId: PRODUCT, companyId: ACME, companyTagIds: [] });
      expect((await world.store.stateOf(none)).unwrap()).toEqual({ productId: PRODUCT, companyId: null, companyTagIds: [] });
      expect((await world.store.stateOf('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.store.stateOf('ticket')).isNone()).toBe(true);
    });

    it('walks the tickets of a company in a product, in every state, newest first and a page at a time', async () => {
      const discarded = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(), previous: { statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } } as const;
      const [first, closed, gone, last] = [
        await seed({ minutes: 1 }),
        await seed({ minutes: 2, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } }),
        await seed({ minutes: 3, state: discarded }),
        await seed({ minutes: 4 }),
      ];
      await seed({ minutes: 5, companyId: GLOBEX });
      await seed({ minutes: 6, productId: OTHER_PRODUCT });
      const page = await world.store.ticketsOf(PRODUCT, ACME, 3);
      expect(page.map((ticket) => ticket.id)).toEqual([last, gone, closed]);
      expect((await world.store.ticketsOf(PRODUCT, ACME.toUpperCase(), 3, page[2])).map((ticket) => ticket.id)).toEqual([first]);
      expect(await world.store.ticketsOf(PRODUCT, 'acme', 3)).toEqual([]);
      expect(await world.store.ticketsOf(PRODUCT, ACME, 3, { id: 'ticket', createdAt: new Date() })).toEqual([]);
    });

    it('writes the field only on the tickets that still have that product and that company, and answers how many', async () => {
      const [acme, globex, none, inB] = [await seed(), await seed({ companyId: GLOBEX }), await seed({ companyId: null }), await seed({ productId: OTHER_PRODUCT })];
      expect(await world.store.write([acme, globex, none, inB], { productId: PRODUCT, companyId: ACME }, [CHURN, MIGRATION])).toBe(1);
      expect(await world.companyTagIdsOf(acme)).toEqual([CHURN, MIGRATION]);
      for (const id of [globex, none, inB]) expect(await world.companyTagIdsOf(id)).toEqual([]);
      expect(await world.store.write([acme, none], { productId: PRODUCT, companyId: null }, [])).toBe(1); // a ticket without a company is a pair too
      expect(await world.store.write([acme], { productId: PRODUCT, companyId: ACME }, [])).toBe(1);
      expect(await world.companyTagIdsOf(acme)).toEqual([]);
      expect(await world.store.write(['ticket'], { productId: PRODUCT, companyId: ACME }, [CHURN])).toBe(0);
    });
  });
}
