import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import type { ActorRef, ProductMembership } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchEngine } from '../../../application/ports/ticket-search.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { DeliveryStatus, Message, ReplyFailureReason } from '../../../domain/message.js';
import type { MessageRepository } from '../../../domain/message.repository.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

export interface TicketSearchWorld {
  readonly search: TicketSearch;
  readonly tickets: TicketRepository;
  /** Where the messages are stored; required by an adapter with the `messages` capability (ADR-0082 §6 phase B). */
  readonly messages?: MessageRepository;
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
  /**
   * The text of the messages finds their ticket (ADR-0082 §6 phase B): every adapter (in-memory, `$text` and Atlas Search).
   */
  readonly messages: boolean;
  /**
   * ADR-0087 §9: a `MARKDOWN` message is found by its search form (the text without marks, with the text of its images and the names of its files), never by
   * its marks, a link address or a file reference: the stores (`$text` and Atlas Search) index that form.
   */
  readonly markdownSearchForm: boolean;
}

/** What a message of the contract is: a customer's, an internal note, or a reply in a delivery state. */
type MessageKind = 'customer' | 'note' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED';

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
  const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  /** The context of the tenant the work runs in: a store that writes events refuses one of another tenant (`inTenant`). */
  const ctxHere = (): DomainContext => {
    const tenantId = testTenants.current();
    return tenantId === TEST_TENANT_ID ? ctx : contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } });
  };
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
  /** Stores a message of the ticket through the domain (a reply moved to its delivery state before it is written: a message is written once). */
  const say = async (ticket: { id: string }, body: string, kind: MessageKind = 'customer', productId: string = PRODUCT_A): Promise<void> => {
    const messages = world.messages;
    if (messages === undefined) throw new Error('A world with the `messages` capability hands its message repository over');
    const here = ctxHere();
    const message =
      kind === 'customer'
        ? expectOk(Message.customerMessage({ ticketId: ticket.id, productId, contactId: CONTACT, body }, here))
        : kind === 'note'
          ? expectOk(Message.internalNote({ ticketId: ticket.id, productId, agentId: ADA, body }, here))
          : replyIn(kind, ticket.id, productId, body, here);
    expectOk(await messages.save(message));
  };
  const replyIn = (status: Exclude<MessageKind, 'customer' | 'note'>, ticketId: string, productId: string, body: string, context: DomainContext): Message => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId, agentId: ADA, body, signature: null, senderName: 'Ada', sendAt: new Date(T0) }, context));
    if (status === DeliveryStatus.CANCELLED) expectOk(reply.cancelDelivery(ADA, context));
    if (status === DeliveryStatus.SCHEDULED || status === DeliveryStatus.CANCELLED) return reply;
    expectOk(reply.startSending());
    if (status === DeliveryStatus.SENT) expectOk(reply.markDelivered(context));
    if (status === DeliveryStatus.FAILED) expectOk(reply.markFailed(ReplyFailureReason.RETRIES_EXHAUSTED, context));
    return reply;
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

    describe('the name of the contact (ADR-0082 §6 phase C)', () => {
      const of = (displayName: string, email: string): Partial<TicketSnapshot> => ({ contact: { displayName, email, companyId: null } });

      it('finds a ticket by the name of its contact, whatever its case and accents', async () => {
        const ticket = await seed(of('María José Pérez', 'maria.contact@acme.example.com'));
        await seed(of('Ana Soto', 'ana.contact@acme.example.com'));
        expect(await find('perez')).toEqual([ticket.id]);
        expect(await find('MARÍA')).toEqual([ticket.id]);
        // `$text` stems before it folds the accents: an accented ending (`-ía`) typed without its accent is another stem, as with «Facturación».
        if (capabilities.accentedStems) expect(await find('maria')).toEqual([ticket.id]);
      });

      it('ranks a match by the name of the contact with the matches by the fields of the ticket, before a match by a message only', async () => {
        if (capabilities.messages) {
          const byMessage = await seed({ minutes: 30 });
          await say(byMessage, 'Llamó Valdivieso, sigue esperando');
        }
        const byContact = await seed({ ...of('Rocío Valdivieso', 'rocio.contact@acme.example.com'), minutes: 1 });
        expect((await find('valdivieso'))[0]).toBe(byContact.id);
      });

      it('never finds a ticket by the address of its contact (golden rule 7)', async () => {
        const ticket = await seed(of('Pedro Lagos', 'zx.qwerty@nodomain.example.org'));
        expect(await find('lagos')).toEqual([ticket.id]);
        expect(await find('zx.qwerty@nodomain.example.org')).toEqual([]);
        expect(await find('qwerty')).toEqual([]);
        expect(await find('nodomain')).toEqual([]);
      });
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

    if (capabilities.messages) {
      describe('the text of the messages (ADR-0082 §6 phase B)', () => {
        it('finds a ticket by a public customer message, an internal note, and a reply that left, is leaving or failed', async () => {
          const byCustomer = await seed();
          await say(byCustomer, 'La impresora no imprime');
          const byNote = await seed();
          await say(byNote, 'Revisar la impresora del cliente', 'note');
          const bySent = await seed();
          await say(bySent, 'Reinicie la impresora, por favor', 'SENT');
          const bySending = await seed();
          await say(bySending, 'Cambie el cable de la impresora', 'SENDING');
          const byFailed = await seed();
          await say(byFailed, 'Pruebe otra impresora', 'FAILED');
          await say(await seed(), 'Nada que ver');
          expect([...(await find('impresora'))].sort()).toEqual([byCustomer.id, byNote.id, bySent.id, bySending.id, byFailed.id].sort());
        });

        it('never finds a ticket by a reply that was undone or is still scheduled (golden rule 4)', async () => {
          await say(await seed(), 'La impresora quedó lista', 'CANCELLED');
          await say(await seed(), 'La impresora quedó lista', 'SCHEDULED');
          expect(await find('impresora')).toEqual([]);
        });

        it('answers a ticket that matches by its subject and by its messages once', async () => {
          const ticket = await seed({ subject: 'Impresora rota' });
          await say(ticket, 'La impresora sigue rota');
          await say(ticket, 'Otra vez la impresora', 'note');
          expect(await find('impresora')).toEqual([ticket.id]);
        });

        it('ranks the tickets that match by their subject or excerpt before those that match only by a message, whatever their age', async () => {
          const byMessage = await seed({ minutes: 30 });
          await say(byMessage, 'La impresora no imprime, la impresora está rota');
          const bySubject = await seed({ subject: 'Impresora', minutes: 1 });
          const byExcerpt = await seed({ excerpt: 'Mi impresora', minutes: 2 });
          const ids = await find('impresora');
          expect(ids.slice(0, 2).sort()).toEqual([bySubject.id, byExcerpt.id].sort());
          expect(ids[2]).toBe(byMessage.id);
        });

        it('ranks the tickets that match only by a message by their best message, then the newest first', async () => {
          const older = await seed({ minutes: 1 });
          await say(older, 'La impresora');
          const both = await seed({ minutes: 2 });
          await say(both, 'La impresora');
          await say(both, 'La impresora y el escáner del cliente');
          const newer = await seed({ minutes: 3 });
          await say(newer, 'Otra impresora');
          expect(await find('impresora escaner')).toEqual([both.id, newer.id, older.id]);
        });

        it('never finds a message of another tenant, of a product outside the scope, or of a ticket the filters leave out', async () => {
          const here = await seed({ priority: 'URGENT' });
          await say(here, 'La impresora');
          await inTenant(OTHER_TENANT_ID, async () => say(await seed(), 'La impresora'));
          await say(await seed({ productId: PRODUCT_B }), 'La impresora', 'customer', PRODUCT_B);
          await say(await seed(), 'La impresora', 'note');
          await say(await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } }), 'La impresora');
          expect(await find('impresora', { priorities: ['URGENT'] })).toEqual([here.id]);
          expect(await find('impresora', { productId: PRODUCT_B })).toEqual([]);
          expect(await find('impresora')).toHaveLength(2); // the urgent one and the note of the other ticket of product A: not the discarded one
          expect(await find('impresora', { actor: agentOf([]) })).toEqual([]);
        });

        describe('a search restricted to the public messages of some products (ADR-0104 §6: the MCP)', () => {
          const supervisorOfBoth = agentOf([
            { productId: PRODUCT_A, role: 'SUPERVISOR' },
            { productId: PRODUCT_B, role: 'SUPERVISOR' },
          ]);
          const publicIn = (productIds: readonly string[]): Pick<TicketSearchCriteria, 'restriction'> => ({ restriction: { messages: { visibility: 'PUBLIC', productIds } } });

          it('finds a ticket by its own fields in every product, and by a public message only in the products given', async () => {
            const bySubjectInB = await seed({ productId: PRODUCT_B, subject: 'La impresora', minutes: 1 });
            const byMessageInA = await seed({ minutes: 2 });
            await say(byMessageInA, 'La impresora', 'customer');
            const byMessageInB = await seed({ productId: PRODUCT_B, minutes: 3 });
            await say(byMessageInB, 'La impresora', 'customer', PRODUCT_B);
            expect(await find('impresora', { actor: supervisorOfBoth, ...publicIn([PRODUCT_A]) })).toEqual([bySubjectInB.id, byMessageInA.id]);
            expect(await find('impresora', { actor: supervisorOfBoth, ...publicIn([PRODUCT_A, PRODUCT_B]) })).toEqual([bySubjectInB.id, byMessageInB.id, byMessageInA.id]);
          });

          it('never finds a ticket by an internal note, though its product is given; a reply that left is public and finds it', async () => {
            const byNote = await seed();
            await say(byNote, 'La impresora', 'note');
            const byReply = await seed();
            await say(byReply, 'La impresora', 'SENT');
            expect(await find('impresora', publicIn([PRODUCT_A]))).toEqual([byReply.id]);
          });

          it('matches the fields of the tickets only when no product is given', async () => {
            const bySubject = await seed({ subject: 'La impresora' });
            await say(await seed(), 'La impresora', 'customer');
            expect(await find('impresora', publicIn([]))).toEqual([bySubject.id]);
          });

          it('keeps the scope and the filters of the list: a product given that the agent may not list stays out', async () => {
            await say(await seed({ productId: PRODUCT_B }), 'La impresora', 'customer', PRODUCT_B);
            expect(await find('impresora', publicIn([PRODUCT_B]))).toEqual([]);
          });

          it('without a restriction, finds by every message as the panel always did (internal notes and other products included)', async () => {
            const byNote = await seed({ minutes: 1 });
            await say(byNote, 'La impresora', 'note');
            const inB = await seed({ productId: PRODUCT_B, minutes: 2 });
            await say(inB, 'La impresora', 'customer', PRODUCT_B);
            expect(await find('impresora', { actor: supervisorOfBoth })).toEqual([inB.id, byNote.id]);
          });
        });

        it('answers ids only: the text of a message never comes back', async () => {
          await say(await seed(), 'La impresora del tercer piso');
          await world.settle?.();
          const answer = await world.search.search({ scope: scopeOf(supervisorOfA), text: 'impresora', limit: 50 });
          expect(Object.keys(answer).sort()).toEqual(['engine', 'ticketIds', ...('capped' in answer ? ['capped'] : [])].sort());
          expect(JSON.stringify(answer)).not.toMatch(/impresora|piso/i);
        });
      });
    }

    if (capabilities.messages && capabilities.markdownSearchForm) {
      describe('the search form of a markdown message (ADR-0087 §9)', () => {
        const IMAGE = '00000000-0000-7000-8000-0000000001f1';
        const FILE = '00000000-0000-7000-8000-0000000001f2';
        /** An internal note written in the panel's subset, with an inline image and an inline file of its own. */
        const note = async (ticket: { id: string }, body: string): Promise<void> => {
          const messages = world.messages;
          if (messages === undefined) throw new Error('A world with the `messages` capability hands its message repository over');
          expectOk(await messages.save(expectOk(Message.internalNote({ ticketId: ticket.id, productId: PRODUCT_A, agentId: ADA, body, bodyFormat: 'MARKDOWN', attachmentIds: [IMAGE, FILE] }, ctxHere()))));
        };

        it('finds a word in bold, a word split by marks, a word next to an escaped mark, the text of an image and the name of a file', async () => {
          const bold = await seed();
          await note(bold, 'Revisá la **factura** del mes');
          const split = await seed();
          await note(split, 'El re**embol**so sigue pendiente');
          const escaped = await seed();
          await note(escaped, 'Marcado como \\*urgente\\* por el cliente');
          const image = await seed();
          await note(image, `Mirá esto: ![comprobante de pago](attachment:${IMAGE})`);
          const file = await seed();
          await note(file, `Adjunto el [contrato-firmado.pdf](attachment:${FILE})`);
          expect(await find('factura')).toEqual([bold.id]);
          expect(await find('reembolso')).toEqual([split.id]);
          expect(await find('urgente')).toEqual([escaped.id]);
          expect(await find('comprobante')).toEqual([image.id]);
          expect(await find('contrato')).toEqual([file.id]);
        });

        it('never finds a markdown message by the address of a link nor by the reference of a file', async () => {
          await note(await seed(), `Seguí [estos pasos](https://portal.example/devoluciones) y mirá ![captura](attachment:${IMAGE})`);
          expect(await find('devoluciones')).toEqual([]);
          expect(await find('portal')).toEqual([]);
          expect(await find('attachment')).toEqual([]);
          expect(await find('0000000001f1')).toEqual([]);
        });

        it('still finds a plain message by its body as it is, marks included', async () => {
          const plain = await seed();
          await say(plain, 'Mi **factura** no llegó');
          expect(await find('factura')).toEqual([plain.id]);
        });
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
