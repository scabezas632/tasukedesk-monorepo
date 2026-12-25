import type { KnowledgeCalendar } from '../../knowledge/application/ports/knowledge-calendar.js';
import type { KnowledgeProduct, KnowledgeProductDirectory } from '../../knowledge/application/ports/knowledge-product.directory.js';
import type { KnowledgeTopic, KnowledgeTopicDirectory } from '../../knowledge/application/ports/knowledge-topic.directory.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductReader } from '../application/ports/product.reader.js';
import type { ProductSlaReader } from '../application/ports/product-sla.reader.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

/** Implements the knowledge port (ADR-0170 §9): the name of a product and whether it is active, and nothing else of its configuration. */
export class ProductsKnowledgeProductDirectory implements KnowledgeProductDirectory {
  constructor(private readonly products: ProductReader) {}

  async findMany(productIds: readonly string[]): Promise<readonly KnowledgeProduct[]> {
    const rows = await this.products.page({ productIds, limit: productIds.length });
    return rows.map(({ id, name, active }) => ({ id, name, active }));
  }
}

/** Implements the knowledge port (ADR-0042, ADR-0170 §9): the topics of a product, for its articles and for whoever writes them without a role in Desk. */
export class ProductsKnowledgeTopicDirectory implements KnowledgeTopicDirectory {
  constructor(private readonly trees: TopicTreeRepository) {}

  async topicsOf(productId: string): Promise<readonly KnowledgeTopic[]> {
    const id = canonicalUuid(productId);
    if (id === undefined) return []; // BSON UUIDs would throw on it
    const found = await this.trees.findByProduct(id);
    if (found.isNone()) return [];
    return found.unwrap().topics().map(({ id: topicId, name, parentTopicId, depth, archived }) => ({ id: topicId, productId: id, name, parentTopicId, depth, archived }));
  }
}

/** Implements the knowledge port (ADR-0170 §7): the zone of the calendar of a product, which it has whether its SLA clocks run or not. */
export class ProductsKnowledgeCalendar implements KnowledgeCalendar {
  constructor(private readonly products: ProductSlaReader) {}

  async timeZoneOf(productId: string): Promise<string> {
    return (await this.products.slaOf(productId)).map(({ calendar }) => calendar.timeZone).unwrapOr('UTC');
  }
}
