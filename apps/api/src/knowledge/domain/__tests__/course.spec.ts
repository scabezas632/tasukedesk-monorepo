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
  MAX_COURSE_AUDIENCE,
  MAX_COURSE_DESCRIPTION,
  MAX_COURSE_SECTIONS,
  MAX_COURSE_TITLE,
} from '../course.js';
import type { CourseContent, CourseSection, WrittenCourseContent } from '../course.js';
import { COURSE_DRAWINGS, COURSE_DRAWING_VARIANTS } from '../course-image.js';
import type { CourseImage } from '../course-image.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, ANA, LUIS, ENTER, KEYS, INVITE] = [id('aa'), id('e1'), id('e2'), id('a1'), id('a2'), id('a3')];

const agent = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] });
const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (agentId = ANA) => contexts.create({ actor: agent(agentId), correlationId: 'corr-1' });

const content = (overrides: Partial<CourseContent> = {}): CourseContent => ({ title: 'Primeros pasos', description: 'Lo que hace falta para empezar.', audience: '', articleIds: [ENTER, KEYS], certificate: false, language: 'es', translations: [], sections: [], image: null, ...overrides });
const english = { language: 'en', title: 'First steps', description: 'All it takes to begin.', audience: '' } as const;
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
  /** ADR-0178 §2: one line of the editor that tells who the course is for. It hides it from nobody. */
  describe('who it is for', () => {
    const FIELD = 'Para quien registra el día a día en terreno';

    it('is a line that may be missing, also of one the customers see', () => {
      expect(created({ audience: `  ${FIELD} ` }).toSnapshot().content.audience).toBe(FIELD);
      expect(published().toSnapshot().content.audience).toBe('');
      expect(expectOk(Course.create({ productId: PRODUCT, content: { title: 'x', description: '', articleIds: [], certificate: false } }, ctx())).toSnapshot().content.audience).toBe('');
    });

    it('is a change like any other, and none when it says the same', () => {
      const course = published();
      expectOk(course.change(content({ audience: FIELD }), ctx(LUIS)));
      expectOk(course.change(content({ audience: `${FIELD} ` }), ctx(LUIS)));
      expect(typesOf(course)).toEqual([COURSE_UPDATED]);
      expectOk(course.change(content({ translations: [{ ...english, audience: 'For whoever works on site' }] }), ctx()));
      expectOk(course.change(content({ translations: [{ ...english, audience: 'For site crews' }] }), ctx()));
      expect([course.toSnapshot().content.audience, typesOf(course)]).toEqual(['', [COURSE_UPDATED, COURSE_UPDATED]]);
    });

    it('stays as it was, in each language, when it is saved by who does not know of it', () => {
      const course = created({ audience: FIELD, translations: [{ ...english, audience: 'For site crews' }] });
      const written = (overrides: Partial<WrittenCourseContent>): WrittenCourseContent => ({ ...content(), audience: undefined, ...overrides });
      expectOk(course.change(written({ title: 'Otro', translations: [{ language: 'en', title: 'Another', description: english.description }] }), ctx()));
      expect(course.toSnapshot().content).toEqual(content({ title: 'Otro', audience: FIELD, translations: [{ ...english, title: 'Another', audience: 'For site crews' }] }));
      expectOk(course.change(written({ language: 'en', title: 'Another', translations: [{ language: 'es', title: 'Otro', description: '' }] }), ctx()));
      expect(course.toSnapshot().content).toMatchObject({ audience: 'For site crews', translations: [{ language: 'es', audience: FIELD }] });
    });

    it.each<[string, Partial<CourseContent>, string, string]>([
      ['two lines', { audience: 'Uno\nDos' }, 'audience', 'INVALID'],
      ['one that is too long', { audience: 'x'.repeat(MAX_COURSE_AUDIENCE + 1) }, 'audience', 'TOO_LONG'],
      ['one that is too long in another language', { translations: [{ ...english, audience: 'x'.repeat(MAX_COURSE_AUDIENCE + 1) }] }, 'translations', 'TOO_LONG'],
    ])('refuses %s', (_name, overrides, field, reason) => {
      expect(expectErr(Course.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidCourseError)).toMatchObject({ field, reason });
    });
  });

  /** ADR-0182 §2: one for every language. Without one, whoever shows the course draws the automatic one. */
  describe('its image', () => {
    const chart = { kind: 'DRAWING', drawing: 'CHART', variant: 'FIRST' } as const;
    const uploaded = { kind: 'UPLOADED', imageId: id('f1') } as const;

    it('is nothing until somebody chooses it: one of the drawings, or one they uploaded', () => {
      expect(created().toSnapshot().content.image).toBeNull();
      expect(expectOk(Course.create({ productId: PRODUCT, content: { title: 'x', description: '', articleIds: [], certificate: false } }, ctx())).toSnapshot().content.image).toBeNull();
      for (const drawing of COURSE_DRAWINGS)
        for (const variant of COURSE_DRAWING_VARIANTS) expect(created({ image: { kind: 'DRAWING', drawing, variant } }).toSnapshot().content.image).toEqual({ kind: 'DRAWING', drawing, variant });
      expect(created({ image: { kind: 'UPLOADED', imageId: id('f1').toUpperCase() } }).toSnapshot().content.image).toEqual(uploaded);
    });

    it('has the first colours of a drawing for who does not say which (ADR-0184)', () => {
      const course = expectOk(Course.create({ productId: PRODUCT, content: { title: 'x', description: '', articleIds: [], certificate: false, image: { kind: 'DRAWING', drawing: 'CHART' } } }, ctx()));
      expect(course.toSnapshot().content.image).toEqual(chart);
    });

    it('is another with other colours', () => {
      const course = published();
      for (const image of [chart, { ...chart, variant: 'SECOND' }, { ...chart, variant: 'SECOND' }] as const) expectOk(course.change(content({ image }), ctx()));
      expect([course.toSnapshot().content.image, typesOf(course)]).toEqual([{ ...chart, variant: 'SECOND' }, [COURSE_UPDATED, COURSE_UPDATED]]);
    });

    it('is a change like any other, seen at once in a published course, and taken away with nothing', () => {
      const course = published();
      for (const image of [chart, { ...chart }, uploaded, { ...uploaded }, { kind: 'UPLOADED', imageId: id('f2') }, null, null] as const) expectOk(course.change(content({ image }), ctx(LUIS)));
      expect([course.toSnapshot().content.image, typesOf(course)]).toEqual([null, [COURSE_UPDATED, COURSE_UPDATED, COURSE_UPDATED, COURSE_UPDATED]]);
      expect(course.toSnapshot().updatedBy).toBe(LUIS);
    });

    it('stays as it was for who does not know of it', () => {
      const course = created({ image: uploaded });
      expectOk(course.change({ ...content({ title: 'Otro' }), image: undefined }, ctx()));
      expect(course.toSnapshot().content).toEqual(content({ title: 'Otro', image: uploaded }));
    });

    it.each([
      ['a drawing there is not', { kind: 'DRAWING', drawing: 'WHALE' }],
      ['one in colours it does not have', { kind: 'DRAWING', drawing: 'CHART', variant: 'THIRD' }],
      ['one that is not an id', { kind: 'UPLOADED', imageId: 'nada' }],
    ])('is never %s', (_, image) => {
      expect(expectErr(Course.create({ productId: PRODUCT, content: content({ image: image as CourseImage }) }, ctx()), InvalidCourseError)).toMatchObject({ field: 'image', reason: 'INVALID' });
    });
  });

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
      expectOk(course.change(content({ translations: [{ language: 'en', title: ' ', description: '', audience: '' }] }), ctx()));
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

  /** ADR-0177 §2. */
  describe('in sections', () => {
    const section = (title: string, articleIds: readonly string[], translations: CourseSection['translations'] = []): CourseSection => ({ title, translations, articleIds });
    const basics = section('Para entrar', [ENTER]);
    const team = section('Tu equipo', [KEYS]);
    const refusal = (overrides: Partial<CourseContent>) => expectErr(Course.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidCourseError);
    const written: WrittenCourseContent = { title: 'Primeros pasos', description: 'Lo que hace falta para empezar.', articleIds: [ENTER, KEYS], certificate: false };

    it('takes at most twenty, each titled as a course is, though two may be titled the same', () => {
      const many = (length: number) => [section('Una', [ENTER, KEYS]), ...Array.from({ length: length - 1 }, () => section('Una', []))];
      expect(created({ sections: many(MAX_COURSE_SECTIONS) }).toSnapshot().content.sections).toHaveLength(MAX_COURSE_SECTIONS);
      expect(created({ sections: [section('  Para entrar ', [ENTER, KEYS])] }).toSnapshot().content.sections[0]?.title).toBe('Para entrar');
      const refused: ReadonlyArray<readonly [readonly CourseSection[], string]> = [
        [many(MAX_COURSE_SECTIONS + 1), 'TOO_MANY'],
        [[section(' ', [ENTER, KEYS])], 'REQUIRED'],
        [[section('x'.repeat(MAX_COURSE_TITLE + 1), [ENTER, KEYS])], 'TOO_LONG'],
        [[section('Uno\nDos', [ENTER, KEYS])], 'INVALID'],
      ];
      for (const [sections, reason] of refused) expect(refusal({ sections })).toMatchObject({ field: 'sections', reason });
    });

    it('has every article in exactly one, in the order of the course', () => {
      const given = created({ sections: [section('Para entrar', [ENTER.toUpperCase()]), team] }).toSnapshot().content;
      expect([given.articleIds, given.sections]).toEqual([[ENTER, KEYS], [basics, team]]);
      const refused: ReadonlyArray<readonly [readonly CourseSection[], string]> = [
        [[basics], 'UNPLACED'],
        [[basics, section('Otra', [ENTER, KEYS])], 'REPEATED'],
        [[basics, section('Otra', [KEYS, INVITE])], 'NOT_LISTED'],
        [[team, basics], 'MISORDERED'],
        [[basics, section('Otra', ['nada'])], 'INVALID'],
      ];
      for (const [sections, reason] of refused) expect(refusal({ sections })).toMatchObject({ field: 'sections', reason });
    });

    it('keeps one without articles, which an editor is still writing', () => {
      const sections = [basics, team, section('Lo que viene', [])];
      expect(published({ sections }).toSnapshot().content.sections).toEqual(sections);
    });

    it('says its title in other languages under the rules of the translations of the course (ADR-0172 §5)', () => {
      const titled = (translations: CourseSection['translations']) => [section('Para entrar', [ENTER, KEYS], translations)];
      const course = published();
      expectOk(course.change(content({ sections: titled([{ language: 'en', title: ' Signing in ' }]) }), ctx()));
      expect([course.toSnapshot().content.sections, typesOf(course)]).toEqual([titled([{ language: 'en', title: 'Signing in' }]), [COURSE_UPDATED]]);
      expect(created({ sections: titled([{ language: 'en', title: ' ' }]) }).toSnapshot().content.sections).toEqual(titled([]));
      const one = { language: 'en', title: 'Signing in' } as const;
      for (const [translations, reason] of [
        [[{ language: 'es', title: 'Entrar' }], 'INVALID'],
        [[one, one], 'INVALID'],
        [[{ language: 'fr' as 'en', title: 'Entrer' }], 'INVALID'],
        [[{ ...one, title: 'x'.repeat(MAX_COURSE_TITLE + 1) }], 'TOO_LONG'],
      ] as const) {
        expect(refusal({ sections: titled(translations) })).toMatchObject({ field: 'sections', reason });
      }
    });

    it('stays as it is for whoever saves without naming the sections, unless the articles changed; an empty list takes them away', () => {
      const sections = [basics, team];
      const course = published({ sections });
      expectOk(course.change({ ...written, articleIds: [ENTER.toUpperCase(), KEYS] }, ctx(LUIS)));
      expect([course.toSnapshot().updatedBy, typesOf(course)]).toEqual([ANA, []]);
      expectOk(course.change({ ...written, title: 'Para empezar' }, ctx()));
      expect([course.toSnapshot().content.sections, typesOf(course)]).toEqual([sections, [COURSE_UPDATED]]);
      expect(expectErr(course.change({ ...written, articleIds: [KEYS, ENTER] }, ctx()), InvalidCourseError)).toMatchObject({ field: 'sections', reason: 'NEEDED' });
      expect([course.articleIds, typesOf(course)]).toEqual([[ENTER, KEYS], []]);
      expectOk(course.change({ ...written, sections: [] }, ctx()));
      expect([course.toSnapshot().content.sections, course.articleIds, typesOf(course)]).toEqual([[], [ENTER, KEYS], [COURSE_UPDATED]]);
    });

    it('is not needed: a course without sections is written and reordered as before', () => {
      const course = expectOk(Course.create({ productId: PRODUCT, content: written }, ctx()));
      expect(course.toSnapshot().content).toEqual(content());
      course.pullEvents();
      expectOk(course.change({ ...written, articleIds: [KEYS, ENTER, INVITE] }, ctx()));
      expect([course.articleIds, course.toSnapshot().content.sections, typesOf(course)]).toEqual([[KEYS, ENTER, INVITE], [], [COURSE_UPDATED]]);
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
