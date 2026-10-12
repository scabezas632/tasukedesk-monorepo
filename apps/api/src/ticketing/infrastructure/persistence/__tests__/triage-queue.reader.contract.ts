import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../../test/support/result.js';
import { aTriageTicket } from '../../../../../test/support/triage-tickets.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TriageQueueReader } from '../../../application/ports/triage-queue.reader.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { PRIORITY_RANK } from '../../../domain/ticket-vocabulary.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

export interface TriageQueueReaderWorld {
  readonly reader: TriageQueueReader;
  readonly tickets: TicketRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';

/** The suite both the in-memory and the Mongo triage queue reader must pass (tdd-workflow, contract tests). */
export function triageQueueReaderContract(make: () => Promise<TriageQueueReaderWorld>): void {
  let world: TriageQueueReaderWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const store = async (snapshot: TicketSnapshot): Promise<string> => {
    expectOk(await world.tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const ids = async (criteria: Partial<Parameters<TriageQueueReader['page']>[0]> = {}): Promise<string[]> => (await world.reader.page({ limit: 50, ...criteria })).map((row) => row.id);

  describe('TriageQueueReader contract', () => {
    it('lists only the tickets in triage, URGENT first and then the longest wait (the oldest last activity), and counts them', async () => {
      const waitingLong = await store(aTriageTicket({ minutes: 1 }));
      const waitingLess = await store(aTriageTicket({ minutes: 5 }));
      const urgent = await store(aTriageTicket({ minutes: 9, priority: 'URGENT' }));
      const low = await store(aTriageTicket({ minutes: 0, priority: 'LOW' }));
      await store(aTriageTicket({ productId: PRODUCT, ownerTeamId: TEAM, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } })); // classified
      const discarded = await store(aTriageTicket({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T13:00:00.000Z'), previous: null } }));
      expect(await ids()).toEqual([urgent, waitingLong, waitingLess, low]);
      // A ticket discarded from triage is stored with no place to go back to, and read back the same way.
      expect((await world.tickets.findById(discarded)).unwrap().toSnapshot().state).toEqual({ type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T13:00:00.000Z'), previous: null });
      expect(await world.reader.count()).toBe(4);
    });

    it('reads a row without the address of the requester', async () => {
      const id = await store(aTriageTicket({ minutes: 3, priority: 'HIGH', messageCount: 2 }));
      const [row] = await world.reader.page({ limit: 1 });
      expect(row).toEqual({
        id,
        number: expect.stringMatching(/^TRI-\d+$/),
        priority: 'HIGH',
        source: 'EMAIL',
        contact: { contactId: '00000000-0000-7000-8000-0000000000c9', displayName: 'Jane Doe', companyId: null },
        createdAt: new Date('2026-06-01T12:03:00.000Z'),
        lastMessageAt: new Date('2026-06-01T12:03:00.000Z'),
        messageCount: 2,
        subject: 'Which product is this?',
        excerpt: 'I wrote to the general address',
      });
      expect(JSON.stringify(row)).not.toContain('jane.canary');
    });

    it('pages by the keyset of the triage order: rank, last activity, then id', async () => {
      const stored = [
        await store(aTriageTicket({ minutes: 2, priority: 'URGENT' })),
        await store(aTriageTicket({ minutes: 1 })),
        await store(aTriageTicket({ minutes: 1 })), // the same instant: the id decides
        await store(aTriageTicket({ minutes: 4 })),
      ];
      const first = await world.reader.page({ limit: 2 });
      expect(first.map((row) => row.id)).toEqual(stored.slice(0, 2));
      const last = first[1] as NonNullable<(typeof first)[number]>;
      const rest = await ids({ after: { createdAt: last.lastMessageAt, id: last.id, priorityRank: PRIORITY_RANK[last.priority] } });
      expect(rest).toEqual(stored.slice(2));
      expect(await ids({ after: { createdAt: last.lastMessageAt, id: 'not-an-id', priorityRank: 2 } })).toEqual([]);
    });

    it('never reads the queue of another organization (ADR-0030)', async () => {
      await store(aTriageTicket());
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await ids()).toEqual([]);
        expect(await world.reader.count()).toBe(0);
      });
    });
  });
}

export { describe };
