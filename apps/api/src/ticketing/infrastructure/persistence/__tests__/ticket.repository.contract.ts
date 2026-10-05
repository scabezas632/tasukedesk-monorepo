import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { Ticket } from '../../../domain/ticket.js';
import type { OpenTicketInput } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';
import { TicketAlreadyExistsError } from '../../../domain/ticketing.errors.js';

export interface TicketRepositoryWorld {
  readonly repository: TicketRepository;
  reset(): Promise<void>;
  /** How many outbox rows exist: what a failed save must not leave behind. */
  outboxRows(): Promise<number>;
}

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
export const TEAM = '00000000-0000-7000-8000-0000000000b1';
export const STATUS = '00000000-0000-7000-8000-0000000000c1';
export const NEXT_STATUS = '00000000-0000-7000-8000-0000000000c2';
export const CONTACT = '00000000-0000-7000-8000-0000000000cc';
export const COMPANY = '00000000-0000-7000-8000-0000000000dd';
export const TOPIC = '00000000-0000-7000-8000-0000000000f1';
export const AGENT = '00000000-0000-7000-8000-0000000000e1';

/** The suite both the in-memory and the Mongo ticket repository must pass (tdd-workflow, contract tests). */
export function ticketRepositoryContract(make: () => Promise<TicketRepositoryWorld>): void {
  let world: TicketRepositoryWorld;
  let ctx: DomainContext;
  let sequence = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
  });
  const aTicket = (override: Partial<OpenTicketInput> = {}): Ticket => {
    sequence += 1;
    return expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
          firstMessageId: ctx.nextId(),
          ...override,
        },
        ctx,
      ),
    );
  };
  const stored = async (ticket: Ticket): Promise<Ticket> => (await world.repository.findById(ticket.id)).unwrap();

  describe('TicketRepository contract', () => {
    it('persists and reloads every field, the contact snapshot and the dates included, with the version', async () => {
      const ticket = aTicket({ topicId: TOPIC, externalId: 'ext-1', priority: 'HIGH' });
      expectOk(ticket.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toEqual({ ...ticket.toSnapshot(), version: 1 });
    });

    it('persists a ticket without a company, a topic, an external id or an assignee', async () => {
      const ticket = aTicket({ contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null } });
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ topicId: null, externalId: null, assigneeId: null, contact: { companyId: null } });
    });

    it('answers None for an unknown id and for a value that is not an id', async () => {
      expectOk(await world.repository.save(aTicket()));
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.repository.findById('not-a-uuid')).isNone()).toBe(true);
    });

    // UUID text is case insensitive: another spelling of an id is the same ticket (an id with letters, so the two spellings differ).
    it('finds a ticket whatever the letter case of its id', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await world.repository.save(Ticket.fromSnapshot({ ...aTicket().toSnapshot(), id })));
      expect((await world.repository.findById(id.toUpperCase())).unwrap().id).toBe(id);
    });

    it('saves again with the loaded version, bumping it, and records the events of each save once', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      expect(await world.outboxRows()).toBe(1); // ticket-opened
      const loaded = await stored(ticket);
      expectOk(loaded.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(loaded));
      expect(await world.outboxRows()).toBe(2); // + ticket-assigned
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 2, assigneeId: AGENT });
    });

    it('saves a ticket that moved to another status with its new status and category, and the event of the move, once', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expectOk(loaded.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.OPEN }, ctx));
      expectOk(await world.repository.save(loaded));
      expect(await world.outboxRows()).toBe(2); // ticket-opened + ticket-status-changed
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 2, state: { type: 'PRODUCT', statusId: NEXT_STATUS, statusCategory: 'OPEN', workflowVersion: 1 } });
    });

    it('saves a ticket that was discarded with why, when and where it was, then one that was restored, each with its event', async () => {
      const ticket = aTicket({ topicId: TOPIC });
      expectOk(await world.repository.save(ticket));
      const discarded = await stored(ticket);
      expectOk(discarded.discard('NOT_SUPPORT', ctx));
      expectOk(await world.repository.save(discarded));
      expect(await world.outboxRows()).toBe(2); // ticket-opened + ticket-discarded
      const reloaded = await stored(ticket);
      expect(reloaded.toSnapshot()).toMatchObject({ version: 2, state: { type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: ctx.now, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
      expect(reloaded.discardInfo()).toEqual({ reason: 'NOT_SUPPORT', discardedAt: ctx.now, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      expectOk(reloaded.restore({ statusId: NEXT_STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect(await world.outboxRows()).toBe(3); // + ticket-restored
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 3, topicId: TOPIC, state: { type: 'PRODUCT', statusId: NEXT_STATUS, statusCategory: 'NEW', workflowVersion: 2 } });
      expect((await stored(ticket)).discardInfo()).toBeUndefined(); // the discard data does not outlive the discard
    });

    it('returns Err(ConcurrencyError) on a stale write, keeping the stored state and writing no event', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      const [a, b] = [await stored(ticket), await stored(ticket)];
      expectOk(a.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(b.acceptMessage(StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(a));
      const rows = await world.outboxRows();
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ assigneeId: AGENT, messageCount: 1 });
      expect(await world.outboxRows()).toBe(rows);
    });

    describe('idempotent intake: one ticket per product, source and external id (ADR-0018, docs/04)', () => {
      const key = (externalId = 'ext-1', productId = PRODUCT, source: 'WEB' | 'EMAIL' | 'API' = 'API') => ({ productId, source, externalId });

      it('finds the ticket of that key, and nobody for another', async () => {
        const ticket = aTicket({ externalId: 'ext-1' });
        expectOk(await world.repository.save(ticket));
        expect((await world.repository.findByExternalId(key())).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findByExternalId(key('ext-2'))).isNone()).toBe(true);
        expect((await world.repository.findByExternalId(key('EXT-1'))).isNone()).toBe(true); // the id is the sender's: compared exactly
      });

      it('scopes the key to the product and the source: another product, or another source, is another ticket', async () => {
        const ticket = aTicket({ externalId: 'ext-1' });
        expectOk(await world.repository.save(ticket));
        expect((await world.repository.findByExternalId(key('ext-1', OTHER_PRODUCT))).isNone()).toBe(true);
        expect((await world.repository.findByExternalId(key('ext-1', PRODUCT, 'WEB'))).isNone()).toBe(true);
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1', productId: OTHER_PRODUCT })));
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1', source: 'WEB' })));
      });

      it('finds nobody for a product that is not an id, without asking the store', async () => {
        expect((await world.repository.findByExternalId(key('ext-1', 'ibu'))).isNone()).toBe(true);
      });

      it('refuses a second ticket with the same key, writing nothing of it', async () => {
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1' })));
        const rows = await world.outboxRows();
        const rival = aTicket({ externalId: 'ext-1' });
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
      });

      it('lets many tickets without an external id coexist (the widget does not always send one)', async () => {
        for (let i = 0; i < 3; i += 1) expectOk(await world.repository.save(aTicket()));
      });

      // ADR-0034 §1: a ticket in triage has no product, and its key is (no product, EMAIL, the Message-ID of the mail).
      it('keys a ticket in triage by no product, its source and its external id: a second one with the same key is refused', async () => {
        const inTriage = (sequenceOverride: number, externalId: string): Ticket =>
          Ticket.fromSnapshot({
            ...aTicket().toSnapshot(),
            id: ctx.nextId(),
            number: `TRI-${sequenceOverride}`,
            version: 0,
            productId: null,
            ownerTeamId: null,
            state: { type: 'PENDING_TRIAGE' },
            source: 'EMAIL',
            externalId,
          });
        expectOk(await world.repository.save(inTriage(1, '<msg-1@mail.example.com>')));
        const rows = await world.outboxRows();
        const rival = inTriage(2, '<msg-1@mail.example.com>');
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
        expectOk(await world.repository.save(inTriage(3, '<msg-2@mail.example.com>'))); // another Message-ID is another ticket
        expectOk(await world.repository.save(aTicket({ source: 'API', externalId: '<msg-1@mail.example.com>' }))); // and a product ticket is another key
      });
    });

    // The ticket number comes from a counter that never hands out the same value twice: a clash is a bug of the counter, not a business
    // outcome, so it is a fault (a rejected promise, as a driver's error is) and never an `Err` a caller could retry.
    it('treats a repeated ticket number as a fault, a rejected promise, never as an outcome', async () => {
      const number = expectOk(TicketNumber.of('IBU', 4242));
      expectOk(await world.repository.save(aTicket({ number })));
      await expect(world.repository.save(aTicket({ number }))).rejects.toBeInstanceOf(Error);
    });
  });
}

export { describe };
