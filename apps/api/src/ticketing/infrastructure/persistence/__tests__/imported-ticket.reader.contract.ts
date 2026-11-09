import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { aTriageTicket } from '../../../../../test/support/triage-tickets.js';
import type { ImportedTicketReader } from '../../../application/ports/imported-ticket.reader.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import type { TicketState } from '../../../domain/ticket-vocabulary.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';

export interface ImportedTicketReaderWorld {
  readonly reader: ImportedTicketReader;
  readonly tickets: TicketRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';

const inStatus = (statusCategory: string): TicketState => ({ type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 1 }) as TicketState;

/** A ticket an import brought from Zendesk (ADR-0078 §2), in a status of the product unless told otherwise. */
const imported = (zendeskId: string, override: Partial<TicketSnapshot> = {}): TicketSnapshot =>
  aTriageTicket({ productId: PRODUCT, ownerTeamId: TEAM, state: inStatus('OPEN'), importedFrom: 'ZENDESK', externalId: `zendesk:${zendeskId}`, ...override });

/** The suite both the in-memory and the Mongo reader of imported tickets must pass (tdd-workflow, contract tests). */
export function importedTicketReaderContract(make: () => Promise<ImportedTicketReaderWorld>): void {
  let world: ImportedTicketReaderWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const store = async (snapshot: TicketSnapshot): Promise<TicketSnapshot> => {
    expectOk(await world.tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot;
  };
  const page = (query: { limit?: number; afterId?: string } = {}) => world.reader.modifiablePage({ system: 'ZENDESK', limit: 50, ...query });

  describe('ImportedTicketReader contract (ADR-0106 §1-§2)', () => {
    it('lists the tickets imported from Zendesk that a new pass could modify, oldest id first, by their ids here and there only', async () => {
      const open = await store(imported('101'));
      const solved = await store(imported('102', { state: inStatus('SOLVED') }));
      await store(imported('103', { state: inStatus('CLOSED') })); // never changes again (ADR-0035)
      await store(imported('104', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T13:00:00.000Z'), previous: null } }));
      await store(aTriageTicket({ importedFrom: 'ZENDESK', externalId: 'zendesk:105' })); // in triage
      await store(aTriageTicket({ productId: PRODUCT, ownerTeamId: TEAM, state: inStatus('OPEN'), source: 'API', externalId: 'zendesk:106' })); // a product's own id, never imported
      await store(aTriageTicket({ productId: PRODUCT, ownerTeamId: TEAM, state: inStatus('OPEN') })); // written here

      expect(await page()).toEqual([
        { id: open.id, number: open.number, sourceId: '101' },
        { id: solved.id, number: solved.number, sourceId: '102' },
      ]);
    });

    it('pages by the id of the last row: a stable keyset whatever a re-sync writes', async () => {
      const first = await store(imported('201'));
      const second = await store(imported('202'));
      const third = await store(imported('203'));

      expect((await page({ limit: 2 })).map((row) => row.id)).toEqual([first.id, second.id]);
      expect((await page({ limit: 2, afterId: second.id })).map((row) => row.id)).toEqual([third.id]);
      expect(await page({ limit: 2, afterId: third.id })).toEqual([]);
      expect(await page({ afterId: second.id.toUpperCase() })).toEqual([{ id: third.id, number: third.number, sourceId: '203' }]); // any spelling of the id
      expect(await page({ afterId: 'not-an-id' })).toEqual([]);
    });

    it("never lists another organization's tickets", async () => {
      await inTenant(OTHER_TENANT_ID, () => store(imported('301')));
      const ours = await store(imported('302'));
      expect((await page()).map((row) => row.id)).toEqual([ours.id]);
    });
  });
}
