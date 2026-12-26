import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathNotArchivedError } from '../learning-path.errors.js';
import {
  LEARNING_PATH_ARCHIVED,
  LEARNING_PATH_CREATED,
  LEARNING_PATH_PUBLISHED,
  LEARNING_PATH_RESTORED,
  LEARNING_PATH_UPDATED,
  LearningPath,
  MAX_PATH_ARTICLES,
  MAX_PATH_DESCRIPTION,
  MAX_PATH_TITLE,
} from '../learning-path.js';
import type { LearningPathContent, WrittenPathContent } from '../learning-path.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, ANA, LUIS, ENTER, KEYS, INVITE] = [id('aa'), id('e1'), id('e2'), id('a1'), id('a2'), id('a3')];

const agent = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] });
const clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (agentId = ANA) => contexts.create({ actor: agent(agentId), correlationId: 'corr-1' });

const content = (overrides: Partial<LearningPathContent> = {}): LearningPathContent => ({ title: 'Primeros pasos', description: 'Lo que hace falta para empezar.', articleIds: [ENTER, KEYS], certificate: false, language: 'es', translations: [], ...overrides });
const english = { language: 'en', title: 'First steps', description: 'All it takes to begin.' } as const;
const created = (overrides: Partial<LearningPathContent> = {}): LearningPath => {
  const path = expectOk(LearningPath.create({ productId: PRODUCT, content: content(overrides) }, ctx()));
  path.pullEvents();
  return path;
};
const published = (overrides: Partial<LearningPathContent> = {}): LearningPath => {
  const path = created(overrides);
  expectOk(path.publish(ctx()));
  path.pullEvents();
  return path;
};
const typesOf = (path: LearningPath): string[] => path.pullEvents().map((event) => event.type);

/** ADR-0170 §5: an ordered list of articles of one product, which its customers see only once it is published. */
describe('LearningPath', () => {
  describe('create', () => {
    it('starts as a draft that no customer sees, and records who made it', () => {
      const path = expectOk(LearningPath.create({ productId: PRODUCT, content: content() }, ctx()));
      expect(path.toSnapshot()).toEqual({ id: path.id, version: 0, productId: PRODUCT, status: 'DRAFT', content: content(), createdAt: clock.now(), createdBy: ANA, updatedAt: clock.now(), updatedBy: ANA });
      expect(path.isPublished).toBe(false);
      const [event] = path.pullEvents();
      expect(event).toMatchObject({ type: LEARNING_PATH_CREATED, aggregateType: 'LearningPath', aggregateId: path.id, productId: PRODUCT, payload: { pathId: path.id, productId: PRODUCT } });
      expect(knowledgeEventSchemas[LEARNING_PATH_CREATED].safeParse(event?.payload).success).toBe(true);
    });

    it('keeps an unfinished one: only the title is needed to save it', () => {
      expect(created({ description: ' ', articleIds: [] }).toSnapshot().content).toEqual(content({ description: '', articleIds: [] }));
    });

    it('trims what is written, and names each article once, in its order', () => {
      expect(created({ title: '  Primeros pasos ', description: ' Para empezar. ', articleIds: [KEYS.toUpperCase(), ENTER, KEYS] }).toSnapshot().content).toEqual(content({ description: 'Para empezar.', articleIds: [KEYS, ENTER] }));
    });

    it.each<[string, Partial<LearningPathContent>, string, string]>([
      ['a blank title', { title: ' ' }, 'title', 'REQUIRED'],
      ['a title of two lines', { title: 'Uno\nDos' }, 'title', 'INVALID'],
      ['a title that is too long', { title: 'x'.repeat(MAX_PATH_TITLE + 1) }, 'title', 'TOO_LONG'],
      ['a description of two lines', { description: 'Uno\nDos' }, 'description', 'INVALID'],
      ['a description that is too long', { description: 'x'.repeat(MAX_PATH_DESCRIPTION + 1) }, 'description', 'TOO_LONG'],
      ['an article that is not an id', { articleIds: [ENTER, 'nada'] }, 'articleIds', 'INVALID'],
      ['too many articles', { articleIds: Array.from({ length: MAX_PATH_ARTICLES + 1 }, (_, n) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`) }, 'articleIds', 'TOO_LONG'],
    ])('refuses %s', (_name, overrides, field, reason) => {
      expect(expectErr(LearningPath.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidLearningPathError)).toMatchObject({ field, reason, problemField: { field, reason } });
    });

    it('needs a product', () => {
      expect(expectErr(LearningPath.create({ productId: 'nada', content: content() }, ctx()), InvalidLearningPathError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    });
  });

  describe('publish', () => {
    it('shows it to the customers', () => {
      const path = created();
      clock.advance({ minutes: 5 });
      expectOk(path.publish(ctx(LUIS)));
      expect(path.isPublished).toBe(true);
      expect(path.toSnapshot()).toMatchObject({ status: 'PUBLISHED', createdBy: ANA, updatedBy: LUIS, updatedAt: clock.now() });
      const [event] = path.pullEvents();
      expect([event?.type, event?.payload]).toEqual([LEARNING_PATH_PUBLISHED, { pathId: path.id, productId: PRODUCT }]);
      expect(knowledgeEventSchemas[LEARNING_PATH_PUBLISHED].safeParse(event?.payload).success).toBe(true);
    });

    it.each<[string, Partial<LearningPathContent>]>([['description', { description: '' }], ['articleIds', { articleIds: [] }]])('needs its %s', (field, overrides) => {
      const path = created(overrides);
      expect(expectErr(path.publish(ctx()), InvalidLearningPathError)).toMatchObject({ field, reason: 'REQUIRED' });
      expect([path.isPublished, typesOf(path)]).toEqual([false, []]);
    });

    it('changes nothing in one that is published', () => {
      const path = published();
      expectOk(path.publish(ctx(LUIS)));
      expect([path.toSnapshot().updatedBy, typesOf(path)]).toEqual([ANA, []]);
    });
  });

  describe('change', () => {
    it('is seen at once by the customers of one that is published', () => {
      const path = published();
      clock.advance({ minutes: 5 });
      expectOk(path.change(content({ title: 'Para empezar', articleIds: [ENTER, INVITE, KEYS] }), ctx(LUIS)));
      expect(path.toSnapshot()).toMatchObject({ status: 'PUBLISHED', content: { title: 'Para empezar', articleIds: [ENTER, INVITE, KEYS] }, updatedBy: LUIS, updatedAt: clock.now() });
      const [event] = path.pullEvents();
      expect([event?.type, event?.payload]).toEqual([LEARNING_PATH_UPDATED, { pathId: path.id, productId: PRODUCT }]);
      expect(knowledgeEventSchemas[LEARNING_PATH_UPDATED].safeParse(event?.payload).success).toBe(true);
    });

    it('is the order too', () => {
      const path = published();
      expectOk(path.change(content({ articleIds: [KEYS, ENTER] }), ctx()));
      expect([path.articleIds, typesOf(path)]).toEqual([[KEYS, ENTER], [LEARNING_PATH_UPDATED]]);
    });

    it('is whether finishing it gives a certificate (ADR-0170 §7)', () => {
      const path = published();
      expectOk(path.change(content({ certificate: true }), ctx()));
      expect([path.toSnapshot().content.certificate, typesOf(path)]).toEqual([true, [LEARNING_PATH_UPDATED]]);
    });

    it('records nothing when it is what was already there', () => {
      const path = published();
      expectOk(path.change(content({ title: ' Primeros pasos ', articleIds: [ENTER, KEYS, ENTER] }), ctx(LUIS)));
      expect([path.toSnapshot().updatedBy, typesOf(path)]).toEqual([ANA, []]);
    });

    it.each<[string, Partial<LearningPathContent>]>([['description', { description: '' }], ['articleIds', { articleIds: [] }]])('never leaves a published one without its %s', (field, overrides) => {
      const path = published();
      expect(expectErr(path.change(content(overrides), ctx()), InvalidLearningPathError)).toMatchObject({ field, reason: 'REQUIRED' });
      expect([path.toSnapshot().content, typesOf(path)]).toEqual([content(), []]);
      expectOk(created().change(content(overrides), ctx())); // a draft may be left half written
    });
  });

  describe('archive and restore', () => {
    it('takes it from the customers, and back to a draft', () => {
      const path = published();
      expectOk(path.archive(ctx(LUIS)));
      expect(path.toSnapshot()).toMatchObject({ status: 'ARCHIVED', content: content(), updatedBy: LUIS });
      expectOk(path.restore(ctx()));
      expect(path.toSnapshot()).toMatchObject({ status: 'DRAFT', content: content(), updatedBy: ANA });
      const events = path.pullEvents();
      expect(events.map(({ type }) => type)).toEqual([LEARNING_PATH_ARCHIVED, LEARNING_PATH_RESTORED]);
      for (const { payload } of events) expect(knowledgeEventSchemas[LEARNING_PATH_ARCHIVED].safeParse(payload).success).toBe(true);
    });

    it('is neither changed nor published while it is archived', () => {
      const path = created();
      expectOk(path.archive(ctx()));
      path.pullEvents();
      expectErr(path.change(content({ title: 'Otra' }), ctx()), LearningPathArchivedError);
      expectErr(path.publish(ctx()), LearningPathArchivedError);
      expectErr(path.archive(ctx()), LearningPathArchivedError);
      expect(typesOf(path)).toEqual([]);
    });

    it('restores only what is archived', () => {
      for (const path of [created(), published()]) expectErr(path.restore(ctx()), LearningPathNotArchivedError);
    });
  });

  /** ADR-0172 §5: a title and a description in each language, and one order of articles. */
  describe('in several languages', () => {
    it('is told of in each, and changes at once for whoever sees it', () => {
      const path = published();
      expectOk(path.change(content({ translations: [{ ...english, title: '  First steps ' }] }), ctx(LUIS)));
      expect([path.toSnapshot().content.translations, typesOf(path)]).toEqual([[english], [LEARNING_PATH_UPDATED]]);
      expectOk(path.change(content({ translations: [english] }), ctx()));
      expect([path.toSnapshot().updatedBy, typesOf(path)]).toEqual([LUIS, []]);
      expectOk(path.change(content({ translations: [{ language: 'en', title: ' ', description: '' }] }), ctx()));
      expect([path.toSnapshot().content.translations, typesOf(path)]).toEqual([[], [LEARNING_PATH_UPDATED]]);
    });

    it('may have one half written, also while the customers see it', () => {
      const path = published({ translations: [{ ...english, description: '' }] });
      expect(path.toSnapshot().content.translations).toEqual([{ ...english, description: '' }]);
    });

    it('keeps its languages when whoever saves it does not know of them, and begins in Spanish', () => {
      const written: WrittenPathContent = { ...content(), language: undefined, translations: undefined };
      expect(expectOk(LearningPath.create({ productId: PRODUCT, content: written }, ctx())).toSnapshot().content).toEqual(content());
      const path = created({ language: 'en', translations: [{ ...english, language: 'es' }] });
      expectOk(path.change({ ...written, title: 'Getting started' }, ctx()));
      expect(path.toSnapshot().content).toEqual(content({ title: 'Getting started', language: 'en', translations: [{ ...english, language: 'es' }] }));
    });

    it.each<[string, Partial<LearningPathContent>, string, string]>([
      ['one in the language it is written in', { translations: [{ ...english, language: 'es' }] }, 'translations', 'INVALID'],
      ['the same one twice', { translations: [english, english] }, 'translations', 'INVALID'],
      ['one the academy does not speak', { translations: [{ ...english, language: 'fr' as 'en' }] }, 'translations', 'INVALID'],
      ['a language the academy does not speak', { language: 'fr' as 'en' }, 'language', 'INVALID'],
      ['a title of two lines', { translations: [{ ...english, title: 'One\nTwo' }] }, 'translations', 'INVALID'],
      ['a title that is too long', { translations: [{ ...english, title: 'x'.repeat(MAX_PATH_TITLE + 1) }] }, 'translations', 'TOO_LONG'],
      ['a description that is too long', { translations: [{ ...english, description: 'x'.repeat(MAX_PATH_DESCRIPTION + 1) }] }, 'translations', 'TOO_LONG'],
    ])('refuses %s', (_name, overrides, field, reason) => {
      expect(expectErr(created().change(content(overrides), ctx()), InvalidLearningPathError)).toMatchObject({ field, reason });
    });
  });

  it('comes back from its snapshot as it was, and shares nothing with it', () => {
    const snapshot = published().toSnapshot();
    const path = LearningPath.fromSnapshot(snapshot);
    (snapshot.content.articleIds as string[]).push(INVITE);
    expect(path.articleIds).toEqual([ENTER, KEYS]);
    (path.toSnapshot().content.articleIds as string[]).push(INVITE);
    expect(path.articleIds).toEqual([ENTER, KEYS]);
  });
});
