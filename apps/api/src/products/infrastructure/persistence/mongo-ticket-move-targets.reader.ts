import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { activeTopicsOf } from '../../application/ports/topic-page.js';
import type { TicketMoveTargetRow, TicketMoveTargetsReader } from '../../application/ports/ticket-move-targets.reader.js';
import { HELP_DESK_LEVEL } from '../../domain/team.js';
import { topicOf } from './mongo-topic-tree.repository.js';
import { TOPIC_TREE_PROJECTION } from './mongo-topic.reader.js';
import type { ProductDoc } from './product.schema.js';
import type { TeamDoc } from './team.schema.js';
import type { TopicTreeDoc } from './topic-tree.schema.js';

/** ADR-0095 section 2: the active products; of those, the ones with their level-1 team take tickets (`ProductReadiness`). */
export const TICKET_MOVE_TARGET_FILTER = { active: true } as const;
/** What is read of a destination: its name. Never its customer identity, its settings or its version. */
export const TICKET_MOVE_TARGET_PROJECTION = { name: 1 } as const;
/** What is read of a help desk: only which product it belongs to. Never its name or its members. */
export const TICKET_MOVE_HELP_DESK_PROJECTION = { productId: 1 } as const;

/**
 * Three reads in the tenant of the request (the TenantScopedCollection stamps it): the active products, the help desks of those products alone (the unique
 * `{ tenantId, productId, level }` index of ADR-0025 answers it), then the topic trees of the products that have one (`_id` = the product, ADR-0042).
 */
export class MongoTicketMoveTargetsReader implements TicketMoveTargetsReader {
  constructor(
    private readonly products: TenantScopedCollection<ProductDoc>,
    private readonly teams: TenantScopedCollection<TeamDoc>,
    private readonly trees: TenantScopedCollection<TopicTreeDoc>,
  ) {}

  async list(): Promise<readonly TicketMoveTargetRow[]> {
    const active = await this.products.driver.find(TICKET_MOVE_TARGET_FILTER, { projection: TICKET_MOVE_TARGET_PROJECTION });
    if (active.length === 0) return [];
    const helpDesks = await this.teams.driver.find({ productId: { $in: active.map((doc) => doc._id) }, level: HELP_DESK_LEVEL }, { projection: TICKET_MOVE_HELP_DESK_PROJECTION });
    const withHelpDesk = new Set(helpDesks.map((team) => fromBinary(team.productId)));
    const products = active.filter((doc) => withHelpDesk.has(fromBinary(doc._id)));
    if (products.length === 0) return [];
    const trees = await this.trees.driver.find({ _id: { $in: products.map((doc) => doc._id) } }, { projection: TOPIC_TREE_PROJECTION });
    const topicsByProduct = new Map(trees.map((tree) => [fromBinary(tree._id), tree.topics] as const));
    return products.map((doc) => {
      const id = fromBinary(doc._id);
      const topics = topicsByProduct.get(id);
      return { id, name: doc.name, topics: topics === undefined ? [] : activeTopicsOf(id, topics.map(topicOf)) };
    });
  }
}
