import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { SettleLearningPaths } from '../../application/customer-paths.js';
import { ARTICLE_ARCHIVED } from '../../domain/article.js';
import { LEARNING_PATH_PUBLISHED, LEARNING_PATH_UPDATED } from '../../domain/learning-path.js';

/** ADR-0170 §5: what changes which articles are left in a path may finish it for whoever had completed them. Finishing is once per person, so a redelivery changes nothing. */
export class LearningPathsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'knowledge-learning-paths';
  readonly eventTypes = [LEARNING_PATH_UPDATED, LEARNING_PATH_PUBLISHED, ARTICLE_ARCHIVED] as const;

  constructor(private readonly settle: Pick<SettleLearningPaths, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = (event.type === ARTICLE_ARCHIVED ? knowledgeEventSchemas[ARTICLE_ARCHIVED] : knowledgeEventSchemas[LEARNING_PATH_UPDATED]).safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD');
    await this.settle.execute({ ...payload.data, at: event.occurredAt });
  }
}
