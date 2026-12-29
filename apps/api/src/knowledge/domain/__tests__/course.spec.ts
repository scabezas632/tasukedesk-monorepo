import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidCourseError, CourseArchivedError, CourseNotArchivedError } from '../course.errors.js';
import {
  COURSE_ARCHIVED,
  COURSE_CREATED,
  COURSE_PUBLISHED,
  COURSE_RESTORED,
  COURSE_UPDATED,
  Course,
  MAX_COURSE_ARTICLES,
  MAX_COURSE_DESCRIPTION,
  MAX_COURSE_TITLE,
} from '../course.js';
import type { CourseContent, WrittenCourseContent } from '../course.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, ANA, LUIS, ENTER, KEYS, INVITE] = [id('aa'), id('e1'), id('e2'), id('a1'), id('a2'), id('a3')];

const agent = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] });
const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (agentId = ANA) => contexts.create({ actor: agent(agentId), correlationId: 'corr-1' });

const content = (overrides: Partial<CourseContent> = {}): CourseContent => ({ title: 'Primeros pasos', description: 'Lo que hace falta para empezar.', articleIds: [ENTER, KEYS], certificate: false, language: 'es', translations: [], ...overrides });
const english = { language: 'en', title: 'First steps', description: 'All it takes to begin.' } as const;
const created = (overrides: Partial<CourseContent> = {}): Course => {
  const course = expectOk(Course.create({ productId: PRODUCT, content: content(overrides) }, ctx()));
  course.pullEvents();
  return course;
};
const published = (overrides: Partial<CourseContent> = {}): Course => {
  const course = created(overrides);
  expectOk(course.publish(ctx()));
  course.pullEvents();
  return course;
};
const typesOf = (course: Course): string[] => course.pullEvents().map((event) => event.type);

/** ADR-0170 §5: an ordered list of articles of one product, which its customers see only once it is published. */
describe('Course', () => {
  describe('create', () => {
    it('starts as a draft that no customer sees, and records who made it', () => {
      const course = expectOk(Course.create({ productId: PRODUCT, content: content() }, ctx()));
      expect(course.toSnapshot()).toEqual({ id: course.id, version: 0, productId: PRODUCT, status: 'DRAFT', content: content(), createdAt: clock.now(), createdBy: ANA, updatedAt: clock.now(), updatedBy: ANA });
      expect(course.isPublished).toBe(false);
      const [event] = course.pullEvents();
      expect(event).toMatchObject({ type: COURSE_CREATED, aggregateType: 'Course', aggregateId: course.id, productId: PRODUCT, payload: { courseId: course.id, productId: PRODUCT } });
      expect(knowledgeEventSchemas[COURSE_CREATED].safeParse(event?.payload).success).toBe(true);
    });

    it('keeps an unfinished one: only the title is needed to save it', () => {
      expect(created({ description: ' ', articleIds: [] }).toSnapshot().content).toEqual(content({ description: '', articleIds: [] }));
    });

    it('trims what is written, and names each article once, in its order', () => {
      expect(created({ title: '  Primeros pasos ', description: ' Para empezar. ', articleIds: [KEYS.toUpperCase(), ENTER, KEYS] }).toSnapshot().content).toEqual(content({ description: 'Para empezar.', articleIds: [KEYS, ENTER] }));
    });

    it.each<[string, Partial<CourseContent>, string, string]>([
      ['a blank title', { title: ' ' }, 'title', 'REQUIRED'],
      ['a title of two lines', { title: 'Uno\nDos' }, 'title', 'INVALID'],
      ['a title that is too long', { title: 'x'.repeat(MAX_COURSE_TITLE + 1) }, 'title', 'TOO_LONG'],
      ['a description of two lines', { description: 'Uno\nDos' }, 'description', 'INVALID'],
      ['a description that is too long', { description: 'x'.repeat(MAX_COURSE_DESCRIPTION + 1) }, 'description', 'TOO_LONG'],
      ['an article that is not an id', { articleIds: [ENTER, 'nada'] }, 'articleIds', 'INVALID'],
      ['too many articles', { articleIds: Array.from({ length: MAX_COURSE_ARTICLES + 1 }, (_, n) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`) }, 'articleIds', 'TOO_LONG'],
    ])('refuses %s', (_name, overrides, field, reason) => {
      expect(expectErr(Course.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidCourseError)).toMatchObject({ field, reason, problemField: { field, reason } });
    });

    it('needs a product', () => {
      expect(expectErr(Course.create({ productId: 'nada', content: content() }, ctx()), InvalidCourseError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    });
  });

  describe('publish', () => {
    it('shows it to the customers', () => {
      const course = created();
      clock.advance({ minutes: 5 });
      expectOk(course.publish(ctx(LUIS)));
      expect(course.isPublished).toBe(true);
      expect(course.toSnapshot()).toMatchObject({ status: 'PUBLISHED', createdBy: ANA, updatedBy: LUIS, updatedAt: clock.now() });
      const [event] = course.pullEvents();
      expect([event?.type, event?.payload]).toEqual([COURSE_PUBLISHED, { courseId: course.id, productId: PRODUCT }]);
      expect(knowledgeEventSchemas[COURSE_PUBLISHED].safeParse(event?.payload).success).toBe(true);
    });

    it.each<[string, Partial<CourseContent>]>([['description', { description: '' }], ['articleIds', { articleIds: [] }]])('needs its %s', (field, overrides) => {
      const course = created(overrides);
      expect(expectErr(course.publish(ctx()), InvalidCourseError)).toMatchObject({ field, reason: 'REQUIRED' });
      expect([course.isPublished, typesOf(course)]).toEqual([false, []]);
    });

    it('changes nothing in one that is published', () => {
      const course = published();
      expectOk(course.publish(ctx(LUIS)));
      expect([course.toSnapshot().updatedBy, typesOf(course)]).toEqual([ANA, []]);
    });
  });

  describe('change', () => {
    it('is seen at once by the customers of one that is published', () => {
      const course = published();
      clock.advance({ minutes: 5 });
      expectOk(course.change(content({ title: 'Para empezar', articleIds: [ENTER, INVITE, KEYS] }), ctx(LUIS)));
      expect(course.toSnapshot()).toMatchObject({ status: 'PUBLISHED', content: { title: 'Para empezar', articleIds: [ENTER, INVITE, KEYS] }, updatedBy: LUIS, updatedAt: clock.now() });
      const [event] = course.pullEvents();
      expect([event?.type, event?.payload]).toEqual([COURSE_UPDATED, { courseId: course.id, productId: PRODUCT }]);
      expect(knowledgeEventSchemas[COURSE_UPDATED].safeParse(event?.payload).success).toBe(true);
    });

    it('is the order too', () => {
      const course = published();
      expectOk(course.change(content({ articleIds: [KEYS, ENTER] }), ctx()));
      expect([course.articleIds, typesOf(course)]).toEqual([[KEYS, ENTER], [COURSE_UPDATED]]);
    });

    it('is whether finishing it gives a certificate (ADR-0170 §7)', () => {
      const course = published();
      expectOk(course.change(content({ certificate: true }), ctx()));
      expect([course.toSnapshot().content.certificate, typesOf(course)]).toEqual([true, [COURSE_UPDATED]]);
    });

    it('records nothing when it is what was already there', () => {
      const course = published();
      expectOk(course.change(content({ title: ' Primeros pasos ', articleIds: [ENTER, KEYS, ENTER] }), ctx(LUIS)));
      expect([course.toSnapshot().updatedBy, typesOf(course)]).toEqual([ANA, []]);
    });

    it.each<[string, Partial<CourseContent>]>([['description', { description: '' }], ['articleIds', { articleIds: [] }]])('never leaves a published one without its %s', (field, overrides) => {
      const course = published();
      expect(expectErr(course.change(content(overrides), ctx()), InvalidCourseError)).toMatchObject({ field, reason: 'REQUIRED' });
      expect([course.toSnapshot().content, typesOf(course)]).toEqual([content(), []]);
      expectOk(created().change(content(overrides), ctx())); // a draft may be left half written
    });
  });

  describe('archive and restore', () => {
    it('takes it from the customers, and back to a draft', () => {
      const course = published();
      expectOk(course.archive(ctx(LUIS)));
      expect(course.toSnapshot()).toMatchObject({ status: 'ARCHIVED', content: content(), updatedBy: LUIS });
      expectOk(course.restore(ctx()));
      expect(course.toSnapshot()).toMatchObject({ status: 'DRAFT', content: content(), updatedBy: ANA });
      const events = course.pullEvents();
      expect(events.map(({ type }) => type)).toEqual([COURSE_ARCHIVED, COURSE_RESTORED]);
      for (const { payload } of events) expect(knowledgeEventSchemas[COURSE_ARCHIVED].safeParse(payload).success).toBe(true);
    });

    it('is neither changed nor published while it is archived', () => {
      const course = created();
      expectOk(course.archive(ctx()));
      course.pullEvents();
      expectErr(course.change(content({ title: 'Otra' }), ctx()), CourseArchivedError);
      expectErr(course.publish(ctx()), CourseArchivedError);
      expectErr(course.archive(ctx()), CourseArchivedError);
      expect(typesOf(course)).toEqual([]);
    });

    it('restores only what is archived', () => {
      for (const course of [created(), published()]) expectErr(course.restore(ctx()), CourseNotArchivedError);
    });
  });

  /** ADR-0172 §5: a title and a description in each language, and one order of articles. */
  describe('in several languages', () => {
    it('is told of in each, and changes at once for whoever sees it', () => {
      const course = published();
      expectOk(course.change(content({ translations: [{ ...english, title: '  First steps ' }] }), ctx(LUIS)));
      expect([course.toSnapshot().content.translations, typesOf(course)]).toEqual([[english], [COURSE_UPDATED]]);
      expectOk(course.change(content({ translations: [english] }), ctx()));
      expect([course.toSnapshot().updatedBy, typesOf(course)]).toEqual([LUIS, []]);
      expectOk(course.change(content({ translations: [{ language: 'en', title: ' ', description: '' }] }), ctx()));
      expect([course.toSnapshot().content.translations, typesOf(course)]).toEqual([[], [COURSE_UPDATED]]);
    });

    it('may have one half written, also while the customers see it', () => {
      const course = published({ translations: [{ ...english, description: '' }] });
      expect(course.toSnapshot().content.translations).toEqual([{ ...english, description: '' }]);
    });

    it('keeps its languages when whoever saves it does not know of them, and begins in Spanish', () => {
      const written: WrittenCourseContent = { ...content(), language: undefined, translations: undefined };
      expect(expectOk(Course.create({ productId: PRODUCT, content: written }, ctx())).toSnapshot().content).toEqual(content());
      const course = created({ language: 'en', translations: [{ ...english, language: 'es' }] });
      expectOk(course.change({ ...written, title: 'Getting started' }, ctx()));
      expect(course.toSnapshot().content).toEqual(content({ title: 'Getting started', language: 'en', translations: [{ ...english, language: 'es' }] }));
    });

    it.each<[string, Partial<CourseContent>, string, string]>([
      ['one in the language it is written in', { translations: [{ ...english, language: 'es' }] }, 'translations', 'INVALID'],
      ['the same one twice', { translations: [english, english] }, 'translations', 'INVALID'],
      ['one the academy does not speak', { translations: [{ ...english, language: 'fr' as 'en' }] }, 'translations', 'INVALID'],
      ['a language the academy does not speak', { language: 'fr' as 'en' }, 'language', 'INVALID'],
      ['a title of two lines', { translations: [{ ...english, title: 'One\nTwo' }] }, 'translations', 'INVALID'],
      ['a title that is too long', { translations: [{ ...english, title: 'x'.repeat(MAX_COURSE_TITLE + 1) }] }, 'translations', 'TOO_LONG'],
      ['a description that is too long', { translations: [{ ...english, description: 'x'.repeat(MAX_COURSE_DESCRIPTION + 1) }] }, 'translations', 'TOO_LONG'],
    ])('refuses %s', (_name, overrides, field, reason) => {
      expect(expectErr(created().change(content(overrides), ctx()), InvalidCourseError)).toMatchObject({ field, reason });
    });
  });

  it('comes back from its snapshot as it was, and shares nothing with it', () => {
    const snapshot = published().toSnapshot();
    const course = Course.fromSnapshot(snapshot);
    (snapshot.content.articleIds as string[]).push(INVITE);
    expect(course.articleIds).toEqual([ENTER, KEYS]);
    (course.toSnapshot().content.articleIds as string[]).push(INVITE);
    expect(course.articleIds).toEqual([ENTER, KEYS]);
  });
});
