import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathNotArchivedError } from '../learning-path.errors.js';
import { LEARNING_PATH_ARCHIVED, LEARNING_PATH_CREATED, LEARNING_PATH_PUBLISHED, LEARNING_PATH_RESTORED, LEARNING_PATH_UPDATED, LearningPath, MAX_PATH_COURSES } from '../learning-path.js';
import type { WrittenLearningPathContent } from '../learning-path.js';

const id = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [PRODUCT, EDITH] = [id(900), id(901)];

/** ADR-0177 §3: an ordered list of courses of one product. */
describe('a path of courses', () => {
  const ids = new FakeIdGenerator();
  const ctx = () => new DefaultDomainContextFactory(new FakeClock(new Date('2027-01-03T12:00:00.000Z')), ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], teamIds: [] } });
  const content = (overrides: Partial<WrittenLearningPathContent> = {}): WrittenLearningPathContent => ({ title: 'Ruta', description: 'Para empezar.', courseIds: [id(1), id(2)], certificate: false, ...overrides });
  const made = (overrides: Partial<WrittenLearningPathContent> = {}) => expectOk(LearningPath.create({ productId: PRODUCT, content: content(overrides) }, ctx()));

  it('is made as a draft with its courses once each and in order, and says so by ids only', () => {
    const path = made({ title: '  Ruta  ', courseIds: [id(2), id(1), id(2).toUpperCase()] });
    expect(path.toSnapshot()).toMatchObject({ productId: PRODUCT, status: 'DRAFT', content: { title: 'Ruta', courseIds: [id(2), id(1)], certificate: false, language: 'es', translations: [] } });
    expect(path.pullEvents().map(({ type, payload }) => [type, payload])).toEqual([[LEARNING_PATH_CREATED, { learningPathId: path.id, productId: PRODUCT }]]);
  });

  it.each<[string, Partial<WrittenLearningPathContent>, string, string]>([
    ['no title', { title: ' ' }, 'title', 'REQUIRED'],
    ['a title too long', { title: 'x'.repeat(121) }, 'title', 'TOO_LONG'],
    ['a description too long', { description: 'x'.repeat(301) }, 'description', 'TOO_LONG'],
    ['more courses than it takes', { courseIds: Array.from({ length: MAX_PATH_COURSES + 1 }, (_, n) => id(n + 1)) }, 'courseIds', 'TOO_LONG'],
    ['what is no id', { courseIds: ['nope'] }, 'courseIds', 'INVALID'],
    ['a translation into its own language', { translations: [{ language: 'es', title: 't', description: 'd' }] }, 'translations', 'INVALID'],
  ])('is refused with %s', (_name, overrides, field, reason) => {
    expect(expectErr(LearningPath.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidLearningPathError)).toMatchObject({ field, reason });
  });

  it('needs a description and a course to be published, and keeps them while it is', () => {
    for (const [overrides, field] of [[{ description: '' }, 'description'], [{ courseIds: [] }, 'courseIds']] as const) {
      expect(expectErr(made(overrides).publish(ctx()), InvalidLearningPathError)).toMatchObject({ field, reason: 'REQUIRED' });
    }
    const path = made();
    expectOk(path.publish(ctx()));
    expect(expectErr(path.change(content({ courseIds: [] }), ctx()), InvalidLearningPathError)).toMatchObject({ field: 'courseIds' });
  });

  it('moves as a course does, and records nothing when nothing changes', () => {
    const path = made();
    expectOk(path.change(content(), ctx()));
    expectOk(path.change(content({ title: 'Otra' }), ctx()));
    expectOk(path.publish(ctx()));
    expectOk(path.publish(ctx()));
    expectErr(path.restore(ctx()), LearningPathNotArchivedError);
    expectOk(path.archive(ctx()));
    expectErr(path.archive(ctx()), LearningPathArchivedError);
    expectErr(path.publish(ctx()), LearningPathArchivedError);
    expectErr(path.change(content(), ctx()), LearningPathArchivedError);
    expectOk(path.restore(ctx()));
    expect(path.toSnapshot().status).toBe('DRAFT');
    expect(path.pullEvents().map(({ type }) => type)).toEqual([LEARNING_PATH_CREATED, LEARNING_PATH_UPDATED, LEARNING_PATH_PUBLISHED, LEARNING_PATH_ARCHIVED, LEARNING_PATH_RESTORED]);
  });
});
