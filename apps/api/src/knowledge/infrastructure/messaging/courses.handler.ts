import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { SettleCourses } from '../../application/customer-courses.js';
import { ARTICLE_ARCHIVED } from '../../domain/article.js';
import { EXAM_CHANGED } from '../../domain/exam.js';
import { COURSE_ARCHIVED, COURSE_PUBLISHED, COURSE_UPDATED } from '../../domain/course.js';
import { LEARNING_PATH_PUBLISHED, LEARNING_PATH_UPDATED } from '../../domain/learning-path.js';

/** ADR-0170 §5, §6: what changes which articles are left in a course, or whether it asks for its exam, may finish it for whoever had done the rest; and so may
 * what changes which courses are left in a path (ADR-0177 §3). Finishing is once per person, so a redelivery changes nothing. */
export class CoursesHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'knowledge-courses';
  readonly eventTypes = [COURSE_UPDATED, COURSE_PUBLISHED, ARTICLE_ARCHIVED, EXAM_CHANGED, COURSE_ARCHIVED, LEARNING_PATH_UPDATED, LEARNING_PATH_PUBLISHED] as const;

  constructor(private readonly settle: Pick<SettleCourses, 'execute'>) {}

  async handle({ type, payload, occurredAt: at }: EventEnvelope): Promise<void> {
    const contract = knowledgeEventSchemas[type as (typeof this.eventTypes)[number]];
    const parsed = contract.safeParse(payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
    if (!('enabled' in parsed.data)) return this.settle.execute({ ...parsed.data, at });
    const { courseId, productId } = parsed.data;
    if (courseId !== undefined) await this.settle.execute({ courseId, productId, at }); // the exam of an article finishes no course by itself
  }
}
