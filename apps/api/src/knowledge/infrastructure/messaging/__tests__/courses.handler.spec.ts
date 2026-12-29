import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { SettleCourses } from '../../../application/customer-courses.js';
import { CoursesHandler } from '../courses.handler.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, COURSE, ARTICLE, ID, PATH] = [id('aa'), id('d1'), id('c1'), id('e1'), id('a9')];
const AT = new Date('2027-01-03T12:00:00.000Z');

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Course', aggregateId: ID, aggregateVersion: 1, tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'AGENT', id: ID }, correlationId: ID, causationId: ID, payload,
});

/** ADR-0170 §5: what changes which articles are left in a course settles it for whoever had completed them. */
describe('CoursesHandler', () => {
  const make = () => {
    const settled: Array<Parameters<SettleCourses['execute']>[0]> = [];
    return { settled, handler: new CoursesHandler({ execute: (change) => Promise.resolve(void settled.push(change)) }) };
  };

  it('settles the course that changed, and those of an article that was archived, on the day it happened', async () => {
    const { settled, handler } = make();
    expect(handler.consumer).toBe('knowledge-courses');
    expect(handler.eventTypes).toEqual(['knowledge.course-updated', 'knowledge.course-published', 'knowledge.article-archived', 'knowledge.exam-changed', 'knowledge.course-archived', 'knowledge.learning-path-updated', 'knowledge.learning-path-published']);
    for (const type of ['knowledge.course-updated', 'knowledge.course-published']) await handler.handle(envelope(type, { courseId: COURSE, productId: PRODUCT }));
    await handler.handle(envelope('knowledge.article-archived', { articleId: ARTICLE, productId: PRODUCT }));
    expect(settled).toEqual([{ courseId: COURSE, productId: PRODUCT, at: AT }, { courseId: COURSE, productId: PRODUCT, at: AT }, { articleId: ARTICLE, productId: PRODUCT, at: AT }]);
  });

  it('settles the paths of a course that was archived, and a path that changed or was published (ADR-0177 §3)', async () => {
    const { settled, handler } = make();
    await handler.handle(envelope('knowledge.course-archived', { courseId: COURSE, productId: PRODUCT }));
    for (const type of ['knowledge.learning-path-updated', 'knowledge.learning-path-published']) await handler.handle(envelope(type, { learningPathId: PATH, productId: PRODUCT }));
    expect(settled).toEqual([{ courseId: COURSE, productId: PRODUCT, at: AT }, { learningPathId: PATH, productId: PRODUCT, at: AT }, { learningPathId: PATH, productId: PRODUCT, at: AT }]);
  });

  it('settles a course when its exam changes, and nothing when that of an article does', async () => {
    const { settled, handler } = make();
    await handler.handle(envelope('knowledge.exam-changed', { courseId: COURSE, productId: PRODUCT, enabled: false, number: 2 }));
    await handler.handle(envelope('knowledge.exam-changed', { articleId: ARTICLE, productId: PRODUCT, enabled: false, number: 1 }));
    expect(settled).toEqual([{ courseId: COURSE, productId: PRODUCT, at: AT }]);
  });

  it.each(['knowledge.course-updated', 'knowledge.course-published', 'knowledge.article-archived', 'knowledge.exam-changed', 'knowledge.course-archived', 'knowledge.learning-path-updated', 'knowledge.learning-path-published'])('fails for good for a payload of %s that breaks its contract', async (type) => {
    const { settled, handler } = make();
    await expect(handler.handle(envelope(type, { productId: PRODUCT }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(settled).toEqual([]);
  });
});
