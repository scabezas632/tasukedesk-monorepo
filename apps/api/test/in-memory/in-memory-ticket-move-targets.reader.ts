import { activeTopicsOf } from '../../src/products/application/ports/topic-page.js';
import type { TicketMoveTargetRow, TicketMoveTargetsReader } from '../../src/products/application/ports/ticket-move-targets.reader.js';
import type { ProductSnapshot } from '../../src/products/domain/product.js';
import { HELP_DESK_LEVEL } from '../../src/products/domain/team.js';
import type { TeamSnapshot } from '../../src/products/domain/team.js';
import type { TopicTreeSnapshot } from '../../src/products/domain/topic-tree.js';

/** Same contract as the Mongo reader, over the rows of in-memory product, team and topic tree repositories (all tenant-scoped). */
export class InMemoryTicketMoveTargetsReader implements TicketMoveTargetsReader {
  constructor(
    private readonly products: { snapshots(): ProductSnapshot[] },
    private readonly teams: { snapshots(): TeamSnapshot[] },
    private readonly trees: { snapshots(): TopicTreeSnapshot[] },
  ) {}

  list(): Promise<readonly TicketMoveTargetRow[]> {
    const trees = this.trees.snapshots();
    const withHelpDesk = new Set(this.teams.snapshots().filter((team) => team.level === HELP_DESK_LEVEL).map((team) => team.productId));
    const rows = this.products
      .snapshots()
      .filter((s) => s.active && withHelpDesk.has(s.id))
      .map((s) => {
        const tree = trees.find((t) => t.id === s.id);
        return { id: s.id, name: s.name, topics: tree === undefined ? [] : activeTopicsOf(s.id, tree.topics) };
      });
    return Promise.resolve(rows);
  }
}
