import type { CannedResponseProductDirectory } from '../../canned-responses/application/ports/canned-response-product.directory.js';
import type { CannedResponseTeam, CannedResponseTeamDirectory } from '../../canned-responses/application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from '../../canned-responses/application/ports/canned-response-topic.directory.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

/** Implements the canned-responses port (ADR-0080 §2-3, §6): a team's product, its level and its name (shown in the picker). */
export class ProductsCannedResponseTeamDirectory implements CannedResponseTeamDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async find(teamId: string): Promise<Option<CannedResponseTeam>> {
    const id = canonicalUuid(teamId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.teams.findById(id)).map((team) => {
      const { productId, level, name } = team.toSnapshot();
      return { id, productId, level, name };
    });
  }
}

/** Implements the canned-responses port (ADR-0042, ADR-0080 §6): the topics of a quick reply are ACTIVE topics of its product, at any level of its tree. */
export class ProductsCannedResponseTopicDirectory implements CannedResponseTopicDirectory {
  constructor(private readonly trees: TopicTreeRepository) {}

  async areActiveTopicsOf(productId: string, topicIds: readonly string[]): Promise<boolean> {
    if (topicIds.length === 0) return true;
    const product = canonicalUuid(productId);
    const ids = topicIds.map((topicId) => canonicalUuid(topicId));
    if (product === undefined || ids.some((id) => id === undefined)) return false;
    const found = await this.trees.findByProduct(product);
    if (found.isNone()) return false;
    const tree = found.unwrap();
    return ids.every((id) => id !== undefined && tree.isActive(id));
  }

  async lineageOf(productId: string, topicId: string): Promise<readonly string[]> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || id === undefined) return [];
    const found = await this.trees.findByProduct(product);
    if (found.isNone()) return [];
    const tree = found.unwrap();
    const lineage: string[] = [];
    // A tree is at most MAX_TOPIC_DEPTH deep and has no cycles (ADR-0042); the bound only guards a broken document.
    for (let current = tree.topic(id); current !== undefined && lineage.length < 100; current = current.parentTopicId === null ? undefined : tree.topic(current.parentTopicId)) lineage.push(current.id);
    return lineage;
  }
}

/** Implements the canned-responses port (ADR-0080 §4): the name of a product, the `{{product.name}}` field. */
export class ProductsCannedResponseProductDirectory implements CannedResponseProductDirectory {
  constructor(private readonly products: ProductRepository) {}

  async nameOf(productId: string): Promise<Option<string>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.products.findById(id)).map((product) => product.name);
  }
}
