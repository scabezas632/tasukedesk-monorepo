import { describe, expect, it } from 'vitest';
import type { TeamListCriteria, TeamRow } from '../../../../products/application/ports/team.reader.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { ConfiguredZendeskImportTargets } from '../zendesk-import-targets.directory.js';
import type { ZendeskImportTargetSources } from '../zendesk-import-targets.directory.js';

const PRODUCT = '0192f0a0-0000-7000-8000-000000000001';
const BARE = '0192f0a0-0000-7000-8000-000000000011';
const teamRow = (n: number): TeamRow => ({ id: `0192f0a0-0000-7000-8000-${String(1000 + n).padStart(12, '0')}`, productId: PRODUCT, name: `Team ${n}`, level: 2, helpDesk: false, memberIds: ['agent-1'] });

/** P5 review: the targets of the mapping read from the organization's configuration, for an administrator who may hold no role in any product. */
describe('ConfiguredZendeskImportTargets', () => {
  const teams = Array.from({ length: 101 }, (_, n) => teamRow(n));
  const sources = (connected: boolean): ZendeskImportTargetSources => ({
    products: { productsForTriage: () => Promise.resolve([{ productId: PRODUCT, name: 'iBuilder', prefix: 'IBU' }, { productId: BARE, name: 'Bare', prefix: 'BAR' }]) },
    teams: {
      page: (criteria: TeamListCriteria) => {
        const rows = criteria.productId !== PRODUCT ? [] : teams.filter((team) => criteria.after === undefined || team.id > criteria.after);
        return Promise.resolve(rows.slice(0, criteria.limit));
      },
    },
    catalogs: {
      findByProduct: (productId: string) =>
        Promise.resolve(
          productId !== PRODUCT
            ? None
            : Some({
                toSnapshot: () => ({
                  statuses: [
                    { id: 'status-open', name: 'Open', category: 'OPEN', archived: false, syncRole: null },
                    { id: 'status-old', name: 'Old', category: 'ON_HOLD', archived: true, syncRole: null },
                  ],
                }),
              } as never),
        ),
    },
    mailboxes: {
      findByProduct: (productId: string) => Promise.resolve(productId !== PRODUCT ? None : Some({ isConnected: connected, addresses: () => ['support@acme.example', 'help@acme.example'] } as never)),
    },
  });

  it('answers each product that takes tickets with its connected mailbox addresses, every team (all pages, never their members) and its active statuses', async () => {
    const [product, bare] = await new ConfiguredZendeskImportTargets(sources(true)).targets();

    expect(product).toMatchObject({ productId: PRODUCT, name: 'iBuilder', prefix: 'IBU', mailboxes: ['support@acme.example', 'help@acme.example'], statuses: [{ id: 'status-open', name: 'Open', category: 'OPEN' }] });
    expect(product?.teams).toHaveLength(101);
    expect(product?.teams[0]).toEqual({ id: teams[0]?.id, name: 'Team 0' });
    expect(bare).toEqual({ productId: BARE, name: 'Bare', prefix: 'BAR', mailboxes: [], teams: [], statuses: [] });
  });

  it('offers no mailbox of a product whose mailbox is not connected', async () => {
    const [product] = await new ConfiguredZendeskImportTargets(sources(false)).targets();

    expect(product?.mailboxes).toEqual([]);
  });
});
