import type { CannedResponseTeam, CannedResponseTeamDirectory } from '../../src/canned-responses/application/ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from '../../src/canned-responses/application/ports/canned-response-topic.directory.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** The teams products would answer: set them with `add`. */
export class FakeCannedResponseTeamDirectory implements CannedResponseTeamDirectory {
  private readonly teams = new Map<string, CannedResponseTeam>();

  add(team: CannedResponseTeam): this {
    this.teams.set(team.id, team);
    return this;
  }

  find(teamId: string): Promise<Option<CannedResponseTeam>> {
    const team = this.teams.get(canonicalUuid(teamId) ?? '');
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}

/** The active topics of each product products would answer: set them with `add`. */
export class FakeCannedResponseTopicDirectory implements CannedResponseTopicDirectory {
  private readonly active = new Map<string, Set<string>>();

  add(productId: string, ...topicIds: string[]): this {
    const topics = this.active.get(productId) ?? new Set<string>();
    for (const topicId of topicIds) topics.add(topicId);
    this.active.set(productId, topics);
    return this;
  }

  areActiveTopicsOf(productId: string, topicIds: readonly string[]): Promise<boolean> {
    const topics = this.active.get(productId) ?? new Set<string>();
    return Promise.resolve(topicIds.every((topicId) => topics.has(topicId)));
  }
}
