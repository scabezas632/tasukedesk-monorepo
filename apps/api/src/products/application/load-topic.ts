import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TopicNotFoundError } from '../domain/topic.errors.js';
import type { Topic } from '../domain/topic.js';
import type { TopicRepository } from '../domain/topic.repository.js';

/**
 * `Option` to `Result`: for the use cases, a missing topic is the expected failure "not found". The id arrives from a
 * request: UUID text in any letter case is the topic, and a value that is not an id is no topic (the store converts ids
 * to BSON UUIDs and would throw on it).
 */
export async function loadTopic(topics: TopicRepository, topicId: string): Promise<Result<Topic, TopicNotFoundError>> {
  const id = canonicalUuid(topicId);
  if (id === undefined) return Err(new TopicNotFoundError());
  const found = await topics.findById(id);
  return found.isSome() ? Ok(found.unwrap()) : Err(new TopicNotFoundError());
}
