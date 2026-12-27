import type { BulletinTickets, LinkedProductTickets } from '../../src/bulletins/application/ports/bulletin-tickets.js';

/** How many tickets are linked to each bulletin, set by the test. */
export class InMemoryBulletinTickets implements BulletinTickets {
  readonly linked = new Map<string, number>();
  readonly byProduct = new Map<string, readonly LinkedProductTickets[]>();

  linkedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return Promise.resolve(new Map([...this.linked].filter(([id]) => bulletinIds.includes(id))));
  }

  linkedByProduct(bulletinId: string): Promise<readonly LinkedProductTickets[]> {
    return Promise.resolve(this.byProduct.get(bulletinId) ?? []);
  }
}
