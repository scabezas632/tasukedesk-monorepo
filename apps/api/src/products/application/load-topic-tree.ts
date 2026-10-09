import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicTree } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

/**
 * The tree that holds a topic, and the topic's canonical id. `Option` to `Result`: for the use cases, a missing topic is the expected failure "not found". The id arrives
 * from a request: UUID text in any letter case is the topic, and a value that is not an id is no topic (the store converts ids to BSON UUIDs and would throw on it).
 */
export async function loadTreeOfTopic(trees: TopicTreeRepository, topicId: string): Promise<Result<{ tree: TopicTree; topicId: string }, TopicNotFoundError>> {
  const id = canonicalUuid(topicId);
  if (id === undefined) return Err(new TopicNotFoundError());
  const found = await trees.findByTopic(id);
  return found.isSome() ? Ok({ tree: found.unwrap(), topicId: id }) : Err(new TopicNotFoundError());
}
