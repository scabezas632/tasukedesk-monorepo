import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CompanySuggestionCriteria, CompanySuggestionStore } from '../../../application/ports/company-suggestion.store.js';

export interface CompanySuggestionStoreWorld {
  readonly store: CompanySuggestionStore;
  reset(): Promise<void>;
}

const id = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

/** The suite both the in-memory and the Mongo store of the suggestions must pass (tdd-workflow, contract tests). ADR-0092 §3. */
export function companySuggestionStoreContract(make: () => Promise<CompanySuggestionStoreWorld>): void {
  let store: CompanySuggestionStore;
  beforeEach(async () => {
    const world = await make();
    await world.reset();
    store = world.store;
  });
  const domainsOf = async (criteria: CompanySuggestionCriteria): Promise<string[]> => (await store.page(criteria)).map((row) => row.domain);
  const findRow = async (domain: string) => {
    const row = await store.find(domain);
    return row.isSome() ? row.unwrap() : undefined;
  };

  describe('CompanySuggestionStore contract', () => {
    it('creates a row for a count of 1 or more, with the id given and not dismissed, and keeps its id when the count changes', async () => {
      await store.record('acme.example.com', 2, id(1));
      expect(await findRow('acme.example.com')).toEqual({ id: id(1), domain: 'acme.example.com', contactCount: 2, dismissed: false });
      await store.record('acme.example.com', 5, id(2));
      expect(await findRow('acme.example.com')).toEqual({ id: id(1), domain: 'acme.example.com', contactCount: 5, dismissed: false });
    });

    it('removes a row that is not dismissed when its count is 0, and creates none for 0', async () => {
      await store.record('acme.example.com', 2, id(1));
      await store.record('acme.example.com', 0, id(2));
      await store.record('other.example.com', 0, id(3));
      expect(await findRow('acme.example.com')).toBeUndefined();
      expect(await findRow('other.example.com')).toBeUndefined();
    });

    it('keeps a dismissed row at 0, with its dismissal and its id, until its contacts come back', async () => {
      await store.record('acme.example.com', 2, id(1));
      expect(await store.markDismissed('acme.example.com', true)).toBe(true);
      await store.record('acme.example.com', 0, id(2));
      expect(await findRow('acme.example.com')).toEqual({ id: id(1), domain: 'acme.example.com', contactCount: 0, dismissed: true });
      await store.record('acme.example.com', 3, id(3));
      expect(await findRow('acme.example.com')).toEqual({ id: id(1), domain: 'acme.example.com', contactCount: 3, dismissed: true });
    });

    it('changes a dismissal only when it has the other value, and says whether it did', async () => {
      await store.record('acme.example.com', 2, id(1));
      expect(await store.markDismissed('acme.example.com', false)).toBe(false);
      expect(await store.markDismissed('acme.example.com', true)).toBe(true);
      expect(await store.markDismissed('acme.example.com', true)).toBe(false);
      expect(await store.markDismissed('acme.example.com', false)).toBe(true);
      expect(await store.markDismissed('nobody.example.com', true)).toBe(false);
      expect((await findRow('acme.example.com'))?.dismissed).toBe(false);
    });

    it('lists the rows with contacts, the highest count first and then by id, without the dismissed ones unless asked', async () => {
      await store.record('few.example.com', 1, id(1));
      await store.record('many.example.com', 9, id(2));
      await store.record('tie-b.example.com', 4, id(4));
      await store.record('tie-a.example.com', 4, id(3));
      await store.record('hidden.example.com', 7, id(5));
      await store.markDismissed('hidden.example.com', true);
      await store.record('gone.example.com', 0, id(6));
      await store.record('zero.example.com', 2, id(7));
      await store.markDismissed('zero.example.com', true);
      await store.record('zero.example.com', 0, id(8));

      expect(await domainsOf({ includeDismissed: false, limit: 10 })).toEqual(['many.example.com', 'tie-a.example.com', 'tie-b.example.com', 'few.example.com']);
      expect(await domainsOf({ includeDismissed: true, limit: 10 })).toEqual(['many.example.com', 'hidden.example.com', 'tie-a.example.com', 'tie-b.example.com', 'few.example.com']);
    });

    it('pages after a position, each row once', async () => {
      for (const [n, count] of [[1, 3], [2, 3], [3, 2], [4, 1], [5, 1]] as const) await store.record(`d${n}.example.com`, count, id(n));
      const seen: string[] = [];
      let after: { contactCount: number; id: string } | undefined;
      for (;;) {
        const page = await store.page({ includeDismissed: false, limit: 2, ...(after === undefined ? {} : { after }) });
        seen.push(...page.map((row) => row.domain));
        const last = page[page.length - 1];
        if (page.length < 2 || last === undefined) break;
        after = { contactCount: last.contactCount, id: last.id };
      }
      expect(seen).toEqual(['d1.example.com', 'd2.example.com', 'd3.example.com', 'd4.example.com', 'd5.example.com']);
    });

    it('keeps the rows of each tenant apart, the same domain in both included', async () => {
      await store.record('acme.example.com', 2, id(1));
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await findRow('acme.example.com')).toBeUndefined();
        await store.record('acme.example.com', 7, id(2));
        expect(await store.markDismissed('acme.example.com', true)).toBe(true);
        expect(await domainsOf({ includeDismissed: true, limit: 10 })).toEqual(['acme.example.com']);
      });
      expect(await findRow('acme.example.com')).toEqual({ id: id(1), domain: 'acme.example.com', contactCount: 2, dismissed: false });
    });
  });
}
