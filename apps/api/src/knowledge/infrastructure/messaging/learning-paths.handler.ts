import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { SettleLearningPaths } from '../../application/customer-paths.js';
import { ARTICLE_ARCHIVED } from '../../domain/article.js';
import { EXAM_CHANGED } from '../../domain/exam.js';
import { LEARNING_PATH_PUBLISHED, LEARNING_PATH_UPDATED } from '../../domain/learning-path.js';

/** ADR-0170 §5, §6: what changes which articles are left in a path, or whether it asks for its exam, may finish it for whoever had done the rest. Finishing is once per person, so a redelivery changes nothing. */
export class LearningPathsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'knowledge-learning-paths';
  readonly eventTypes = [LEARNING_PATH_UPDATED, LEARNING_PATH_PUBLISHED, ARTICLE_ARCHIVED, EXAM_CHANGED] as const;

  constructor(private readonly settle: Pick<SettleLearningPaths, 'execute'>) {}

  async handle({ type, payload, occurredAt: at }: EventEnvelope): Promise<void> {
    const contract = type === ARTICLE_ARCHIVED || type === EXAM_CHANGED ? knowledgeEventSchemas[type] : knowledgeEventSchemas[LEARNING_PATH_UPDATED];
    const parsed = contract.safeParse(payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
    if (!('enabled' in parsed.data)) return this.settle.execute({ ...parsed.data, at });
    const { pathId, productId } = parsed.data;
    if (pathId !== undefined) await this.settle.execute({ pathId, productId, at }); // the exam of an article finishes no path by itself
  }
}
