import type { CannedResponseTeam, CannedResponseTeamDirectory } from '../../canned-responses/application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from '../../canned-responses/application/ports/canned-response-topic.directory.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

/** Implements the canned-responses port (ADR-0078 §2-3): a team's product and level, never its name. */
export class ProductsCannedResponseTeamDirectory implements CannedResponseTeamDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async find(teamId: string): Promise<Option<CannedResponseTeam>> {
    const id = canonicalUuid(teamId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.teams.findById(id)).map((team) => {
      const { productId, level } = team.toSnapshot();
      return { id, productId, level };
    });
  }
}

/** Implements the canned-responses port (ADR-0042, ADR-0078 §6): the topics of a quick reply are ACTIVE topics of its product, at any level of its tree. */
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
}
