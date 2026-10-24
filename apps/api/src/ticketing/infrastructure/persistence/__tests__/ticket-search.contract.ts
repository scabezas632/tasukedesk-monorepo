import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef, ProductMembership } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchEngine } from '../../../application/ports/ticket-search.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

export interface TicketSearchWorld {
  readonly search: TicketSearch;
  readonly tickets: TicketRepository;
  reset(): Promise<void>;
  /** Waits until what was stored is searchable: an engine that indexes apart from the collection (Atlas Search) lags behind the writes. */
  settle?(): Promise<void>;
}

/** What only some engines do; an adapter without a capability leaves its cases out, explicitly. */
export interface TicketSearchCapabilities {
  /** The engine every answer names. */
  readonly engine: TicketSearchEngine;
  /** Other forms of a Spanish word (`facturas` finds «Factura»). */
  readonly stemming: boolean;
  /** An accented word found without its accent once stemmed (`facturacion` finds «Facturación»): Atlas Search does, `$text` drops the accented suffix first. */
  readonly accentedStems: boolean;
  /** A prefix (`reemb`) and a typo (`reembolzo`) find the word (Atlas Search). */
  readonly prefixesAndTypos: boolean;
}

const PRODUCT_A = '00000000-0000-7000-8000-0000000001aa';
const PRODUCT_B = '00000000-0000-7000-8000-0000000001bb';
const TEAM_1 = '00000000-0000-7000-8000-0000000001b1';
const STATUS_NEW = '00000000-0000-7000-8000-0000000001c1';
const CONTACT = '00000000-0000-7000-8000-0000000001c9';
const ADA = '00000000-0000-7000-8000-0000000001e1';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const policy = new TicketAccessPolicy();
const agentOf = (memberships: readonly ProductMembership[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships, teamIds: [TEAM_1] });
const scopeOf = (actor: ActorRef): TicketVisibilityScope => policy.listScopeOf(actor) ?? { wholeProductIds: [], memberProductIds: [], teamIds: [] };
const supervisorOfA = agentOf([{ productId: PRODUCT_A, role: 'SUPERVISOR' }]);

/** The suite every `TicketSearch` adapter passes (tdd-workflow, contract tests): what the agent may list, in the tenant of the context, best first. */
export function ticketSearchContract(make: () => Promise<TicketSearchWorld>, capabilities: TicketSearchCapabilities): void {
  let world: TicketSearchWorld;
  let sequence = 0;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  /** Stores a ticket of product A (in NEW) created `minutes` after T0, with whatever the test overrides. Answers its id and its number. */
  const seed = async (override: Partial<TicketSnapshot> & { minutes?: number } = {}): Promise<{ id: string; number: string }> => {
    sequence += 1;
    const { minutes = sequence, ...rest } = override;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1000 + sequence)),
          productId: PRODUCT_A,
          ownerTeamId: TEAM_1,
          statusId: STATUS_NEW,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane.search@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'Hola',
        },
        ctx,
      ),
    );
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, subject: null, excerpt: 'Hola', createdAt: new Date(T0 + minutes * 60_000), lastMessageAt: new Date(T0 + minutes * 60_000), ...rest };
    expectOk(await world.tickets.save(Ticket.fromSnapshot(snapshot)));
    return { id: snapshot.id, number: snapshot.number };
  };
  const find = async (text: string, criteria: Partial<TicketSearchCriteria> & { actor?: ActorRef } = {}): Promise<readonly string[]> => {
    const { actor = supervisorOfA, ...rest } = criteria;
    await world.settle?.();
    return (await world.search.search({ scope: scopeOf(actor), text, limit: 50, ...rest })).ticketIds;
  };

  describe('TicketSearch contract', () => {
    it('finds the tickets whose subject or excerpt has a word, whatever its case and accents, and says which engine answered', async () => {
      const bySubject = await seed({ subject: 'Reembolso pendiente' });
      const byExcerpt = await seed({ excerpt: 'Pido el REEMBOLSO de la compra' });
      await seed({ subject: 'Cambio de contraseña' });
      expect([...(await find('reembolso'))].sort()).toEqual([bySubject.id, byExcerpt.id].sort());
      const accented = await seed({ subject: 'Teléfono sin línea' });
      expect(await find('TELEFONO')).toEqual([accented.id]);
      expect(await find('linea')).toEqual([accented.id]);
      expect(await find('contrasena')).toHaveLength(1);
      expect((await world.search.search({ scope: scopeOf(supervisorOfA), text: 'reembolso', limit: 50 })).engine).toBe(capabilities.engine);
    });

    it('finds a ticket by the digits of its number, as a word', async () => {
      const ticket = await seed({ subject: 'Sin relación' });
      await seed({ subject: 'Otro' });
      const digits = ticket.number.split('-')[1] as string;
      expect(await find(digits)).toEqual([ticket.id]);
    });

    it('ranks a ticket that has more of the words first, and the newest first at equal relevance', async () => {
      const older = await seed({ subject: 'Factura duplicada', minutes: 1 });
      const both = await seed({ subject: 'Factura reembolso', minutes: 2 });
      const newer = await seed({ subject: 'Factura vencida', minutes: 3 });
      expect(await find('factura reembolso')).toEqual([both.id, newer.id, older.id]);
    });

    it('answers at most `limit` ids, the most relevant ones', async () => {
      for (let i = 0; i < 4; i += 1) await seed({ subject: 'Factura', minutes: i });
      const newest = await seed({ subject: 'Factura', minutes: 10 });
      const ids = await find('factura', { limit: 2 });
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(newest.id);
    });

    it('finds nothing when no word matches, or when the text has no word at all', async () => {
      await seed({ subject: 'Factura' });
      expect(await find('reembolso')).toEqual([]);
      expect(await find('"" -- "')).toEqual([]);
    });

    it('reads no operator: quotes and a leading minus are ignored, never a phrase or a negation', async () => {
      const invoice = await seed({ subject: 'Factura duplicada' });
      const refund = await seed({ subject: 'Reembolso pedido' });
      expect(await find('"factura')).toEqual([invoice.id]);
      expect(await find('-factura')).toEqual([invoice.id]);
      expect([...(await find('reembolso -factura'))].sort()).toEqual([invoice.id, refund.id].sort());
      expect(await find('"duplicada factura"')).toEqual([invoice.id]); // words in any order: no phrase
    });

    it('finds nothing in an empty store', async () => {
      expect(await find('factura')).toEqual([]);
    });

    it('answers a full page out of more matches than it holds, newest first at equal relevance', async () => {
      const seeded: string[] = [];
      for (let i = 0; i < 30; i += 1) seeded.push((await seed({ subject: 'Factura', minutes: i })).id);
      expect(await find('factura', { limit: 25 })).toEqual(seeded.slice(5).reverse());
    });

    it('refuses a limit that is not a positive integer: a bug of the caller, never an empty answer', async () => {
      for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        await expect(world.search.search({ scope: scopeOf(supervisorOfA), text: 'factura', limit })).rejects.toThrow(RangeError);
      }
    });

    if (capabilities.accentedStems) {
      it('finds an accented word typed without its accent (facturacion finds «Facturación»)', async () => {
        const billing = await seed({ subject: 'Problema de facturación' });
        await seed({ subject: 'Cambio de contraseña' });
        expect(await find('facturacion')).toEqual([billing.id]);
      });
    }

    if (capabilities.prefixesAndTypos) {
      it('finds a word by its prefix and despite one typo', async () => {
        const refund = await seed({ subject: 'Reembolso pendiente' });
        await seed({ subject: 'Cambio de contraseña' });
        expect(await find('reemb')).toEqual([refund.id]);
        expect(await find('reembolzo')).toEqual([refund.id]);
      });
    }

    if (capabilities.stemming) {
      it('finds the other forms of a Spanish word (stemming)', async () => {
        const invoice = await seed({ subject: 'Factura duplicada' });
        const refunds = await seed({ excerpt: 'Tengo dos reembolsos pendientes' });
        expect(await find('facturas')).toEqual([invoice.id]);
        expect(await find('reembolso')).toEqual([refunds.id]);
      });
    }

    describe('what the agent may list (ADR-0017, ADR-0063): the scope and the filters are part of the query', () => {
      it('never finds a ticket of a product the agent has no role in, and nothing with an empty scope', async () => {
        const here = await seed({ subject: 'Factura' });
        await seed({ subject: 'Factura', productId: PRODUCT_B });
        expect(await find('factura')).toEqual([here.id]);
        expect(await find('factura', { actor: agentOf([]) })).toEqual([]);
      });

      it('applies the filters of the list', async () => {
        const urgent = await seed({ subject: 'Factura', priority: 'URGENT' });
        const mine = await seed({ subject: 'Factura', assigneeId: ADA });
        await seed({ subject: 'Factura' });
        expect(await find('factura', { priorities: ['URGENT'] })).toEqual([urgent.id]);
        expect(await find('factura', { assignees: [{ agentId: ADA }] })).toEqual([mine.id]);
        expect(await find('factura', { productId: PRODUCT_B })).toEqual([]);
        expect(await find('factura', { statusCategories: ['SOLVED'] })).toEqual([]);
      });

      it('lists no discarded ticket unless the filter asks for them', async () => {
        const live = await seed({ subject: 'Factura' });
        const discarded = await seed({ subject: 'Factura', state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } });
        expect(await find('factura')).toEqual([live.id]);
        expect(await find('factura', { discarded: true })).toEqual([discarded.id]);
      });
    });

    it('finds only the tickets of the tenant of the context (ADR-0030)', async () => {
      const here = await seed({ subject: 'Factura' });
      const there = await inTenant(OTHER_TENANT_ID, () => seed({ subject: 'Factura' }));
      expect(await find('factura')).toEqual([here.id]);
      expect(await inTenant(OTHER_TENANT_ID, () => find('factura'))).toEqual([there.id]);
    });
  });
}
