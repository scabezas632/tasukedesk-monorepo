import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleArchivedError, ArticleNotArchivedError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from '../article.errors.js';
import {
  ARTICLE_ARCHIVED,
  ARTICLE_CREATED,
  ARTICLE_DRAFT_DISCARDED,
  ARTICLE_PUBLISHED,
  ARTICLE_RENEWED,
  ARTICLE_RESTORED,
  ARTICLE_REVIEW_CHANGED,
  ARTICLE_UPDATED,
  Article,
  articleFileIdsOf,
  MAX_ARTICLE_IMAGES,
  MAX_ARTICLE_SUMMARY,
  MAX_ARTICLE_TEXT,
  MAX_ARTICLE_TITLE,
  MAX_ARTICLE_TOPICS,
} from '../article.js';
import { MAX_SCREEN_NAME, MAX_SCREEN_URL } from '../article-screen.js';
import { reviewStateOf } from '../article-review.js';
import type { ArticleDraft } from '../article.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';
const TOPIC_A = '00000000-0000-7000-8000-0000000000c1';
const TOPIC_B = '00000000-0000-7000-8000-0000000000c2';
const IMAGE_A = '00000000-0000-7000-8000-0000000000f1';
const IMAGE_B = '00000000-0000-7000-8000-0000000000f2';
const VIDEO_A = '00000000-0000-7000-8000-0000000000d1';
const VIDEO_B = '00000000-0000-7000-8000-0000000000d2';
const CAPTIONS_A = '00000000-0000-7000-8000-0000000000b1';
const CAPTIONS_B = '00000000-0000-7000-8000-0000000000b2';
const imagesText = (count: number): string => Array.from({ length: count }, (_, i) => `![Foto](attachment:00000000-0000-7000-8000-${String(i).padStart(12, '0')})`).join('\n\n');

const agent = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] });
const clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (agentId = ANA) => contexts.create({ actor: agent(agentId), correlationId: 'corr-1' });

const content = (overrides: Partial<ArticleDraft> = {}) => ({
  title: 'Cómo cambiar la clave',
  summary: 'Los pasos para cambiar la clave de la cuenta.',
  text: '# Pasos\n\n1. Abre **Mi cuenta**.',
  topicIds: [TOPIC_A],
  language: 'es' as const,
  video: null,
  captionsId: null,
  audioId: null,
  screen: null,
  ...overrides,
});
const created = (overrides: Partial<ArticleDraft> = {}): Article => {
  const article = expectOk(Article.create({ productId: PRODUCT, content: content(overrides) }, ctx()));
  article.pullEvents();
  return article;
};
const published = (overrides: Partial<ArticleDraft> = {}): Article => {
  const article = created(overrides);
  expectOk(article.publish(ctx()));
  article.pullEvents();
  return article;
};
const typesOf = (article: Article): string[] => article.pullEvents().map((event) => event.type);

/** ADR-0170 §1: an article of one product, written as a draft and read by the customers only once published. */
describe('Article', () => {
  describe('its video (ADR-0179 §1)', () => {
    const video = { id: VIDEO_A, coverId: IMAGE_A };

    it('is one, with a cover if it has any, and none unless it is said', () => {
      expect(created({ video: { id: VIDEO_A.toUpperCase(), coverId: IMAGE_A.toUpperCase() } }).video).toEqual(video);
      expect(created({ video: { id: VIDEO_A, coverId: null } }).video).toEqual({ id: VIDEO_A, coverId: null });
      expect([created({ video: undefined }).video, created({ video: null }).video]).toEqual([null, null]);
    });

    it('stays as it was for whoever saves without saying anything of it, and null takes it away', () => {
      const article = created({ video });
      expectOk(article.saveDraft(content({ title: 'Otro', video: undefined }), ctx()));
      expect([article.video, typesOf(article)]).toEqual([video, [ARTICLE_UPDATED]]);
      expectOk(article.saveDraft(content({ title: 'Otro', video: { ...video } }), ctx()));
      expect(typesOf(article)).toEqual([]);
      expectOk(article.saveDraft(content({ title: 'Otro', video: null }), ctx()));
      expect([article.video, typesOf(article)]).toEqual([null, [ARTICLE_UPDATED]]);
    });

    it('is of the draft until it is published, as the text is', () => {
      const article = published({ video });
      expectOk(article.saveDraft(content({ video: { id: VIDEO_B, coverId: null } }), ctx()));
      expect([article.published?.content.video, article.video]).toEqual([video, { id: VIDEO_B, coverId: null }]);
      expectOk(article.saveDraft(content({ video }), ctx()));
      expect(article.toSnapshot().draft).toBeNull();
      expectOk(article.saveDraft(content({ video: { ...video, coverId: null } }), ctx()));
      expectOk(article.publish(ctx()));
      expect(article.published?.content.video).toEqual({ id: VIDEO_A, coverId: null });
    });

    it('does not count its cover among the images of the text', () => {
      expect(created({ text: imagesText(MAX_ARTICLE_IMAGES), video }).fileIdsIn().image).toHaveLength(MAX_ARTICLE_IMAGES + 1);
      expect(articleFileIdsOf({ text: `![Foto](attachment:${IMAGE_A})`, video })).toEqual({ image: [IMAGE_A], video: [VIDEO_A], captions: [] });
    });
  });

  describe('its subtitles (ADR-0179 §5)', () => {
    const captionsOf = (article: Article): string | null | undefined => article.toSnapshot().draft?.captionsId;

    it('are those that are said, and none unless they are', () => {
      expect(captionsOf(created({ captionsId: CAPTIONS_A.toUpperCase() }))).toBe(CAPTIONS_A);
      expect([captionsOf(created({ captionsId: undefined })), captionsOf(created({ captionsId: null }))]).toEqual([null, null]);
    });

    it('stay as they were for whoever saves without saying anything of them, also with another video, and null takes them away', () => {
      const article = created({ video: { id: VIDEO_A, coverId: null }, captionsId: CAPTIONS_A });
      expectOk(article.saveDraft(content({ video: { id: VIDEO_B, coverId: null }, captionsId: undefined }), ctx()));
      expect([captionsOf(article), typesOf(article)]).toEqual([CAPTIONS_A, [ARTICLE_UPDATED]]);
      expectOk(article.saveDraft(content({ video: undefined, captionsId: CAPTIONS_A }), ctx()));
      expect(typesOf(article)).toEqual([]);
      expectOk(article.saveDraft(content({ video: undefined, captionsId: null }), ctx()));
      expect([captionsOf(article), typesOf(article)]).toEqual([null, [ARTICLE_UPDATED]]);
    });

    it('are of the draft until it is published, as the text is', () => {
      const article = published({ captionsId: CAPTIONS_A });
      expectOk(article.saveDraft(content({ captionsId: undefined }), ctx()));
      expect(article.toSnapshot().draft).toBeNull();
      expectOk(article.saveDraft(content({ captionsId: CAPTIONS_B }), ctx()));
      expect([article.published?.content.captionsId, captionsOf(article), article.fileIdsIn().captions]).toEqual([CAPTIONS_A, CAPTIONS_B, [CAPTIONS_B]]);
      expectOk(article.publish(ctx()));
      expect(article.published?.content.captionsId).toBe(CAPTIONS_B);
    });
  });

  describe('the screen it explains (ADR-0189)', () => {
    const DOCUMENTS = { name: 'Documentos', url: 'https://app.example.test/documents' };
    const screenOf = (article: Article) => article.toSnapshot().draft?.screen;

    it('is a name and a whole address, tidied, and there is none unless it is said', () => {
      expect(screenOf(created({ screen: { name: '  Documentos ', url: ' HTTPS://App.Example.test/documents ' } }))).toEqual(DOCUMENTS);
      expect([undefined, null, { name: ' ', url: '' }].map((screen) => screenOf(created({ screen })))).toEqual([null, null, null]);
    });

    it('stays as it was for whoever saves without saying anything of it, and null takes it away', () => {
      const article = created({ screen: DOCUMENTS });
      expectOk(article.saveDraft(content({ screen: undefined }), ctx()));
      expectOk(article.saveDraft(content({ screen: { ...DOCUMENTS } }), ctx()));
      expect([screenOf(article), typesOf(article)]).toEqual([DOCUMENTS, []]);
      for (const change of [{ ...DOCUMENTS, name: 'Archivos' }, { ...DOCUMENTS, url: 'https://app.example.test/files' }, null]) {
        expectOk(article.saveDraft(content({ screen: change }), ctx()));
        expect([screenOf(article), typesOf(article)]).toEqual([change, [ARTICLE_UPDATED]]);
      }
    });

    it('is of the draft until it is published, as the text is', () => {
      const article = published({ screen: DOCUMENTS });
      expectOk(article.saveDraft(content({ screen: null }), ctx()));
      expect([article.published?.content.screen, screenOf(article)]).toEqual([DOCUMENTS, null]);
      expectOk(article.publish(ctx()));
      expect(article.published?.content.screen).toBeNull();
    });
  });

  describe('create', () => {
    it('starts as a draft nobody but its authors sees, and records who wrote it', () => {
      const article = expectOk(Article.create({ productId: PRODUCT, content: content() }, ctx()));
      expect(article.toSnapshot()).toMatchObject({ productId: PRODUCT, status: 'DRAFT', draft: content(), published: null, lastNumber: 0, createdBy: ANA, updatedBy: ANA, updatedAt: clock.now() });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_CREATED, aggregateType: 'Article', aggregateId: article.id, productId: PRODUCT, payload: { articleId: article.id, productId: PRODUCT } });
      expect(knowledgeEventSchemas[ARTICLE_CREATED].safeParse(event?.payload).success).toBe(true);
    });

    it('keeps an unfinished draft: only the title is needed to save it', () => {
      expect(created({ summary: ' ', text: '', topicIds: [] }).toSnapshot().draft).toEqual({ title: 'Cómo cambiar la clave', summary: '', text: '', topicIds: [], language: 'es', video: null, captionsId: null, audioId: null, screen: null });
    });

    it('trims the title and the summary, and names each topic once', () => {
      expect(created({ title: '  Clave ', summary: ' Uno ', topicIds: [TOPIC_A, TOPIC_A.toUpperCase(), TOPIC_B] }).toSnapshot().draft).toMatchObject({ title: 'Clave', summary: 'Uno', topicIds: [TOPIC_A, TOPIC_B] });
    });

    it.each<[string, Partial<ArticleDraft>, string, string]>([
      ['no title', { title: '  ' }, 'title', 'REQUIRED'],
      ['a title that is too long', { title: 'a'.repeat(MAX_ARTICLE_TITLE + 1) }, 'title', 'TOO_LONG'],
      ['a title of two lines', { title: 'Uno\nDos' }, 'title', 'INVALID'],
      ['a summary that is too long', { summary: 'a'.repeat(MAX_ARTICLE_SUMMARY + 1) }, 'summary', 'TOO_LONG'],
      ['a text that is too long', { text: 'a'.repeat(MAX_ARTICLE_TEXT + 1) }, 'text', 'TOO_LONG'],
      ['a text outside the subset', { text: '<b>Hola</b>' }, 'text', 'HTML_NOT_ALLOWED'],
      ['an image without words', { text: `![](attachment:${IMAGE_A})` }, 'text', 'IMAGE_ALT_REQUIRED'],
      ['an image from elsewhere', { text: '![Foto](https://example.test/foto.png)' }, 'text', 'IMAGE_SOURCE_NOT_ALLOWED'],
      ['a file, which an article does not carry', { text: `[Hola.pdf](attachment:${IMAGE_A})` }, 'text', 'FILE_NOT_ALLOWED'],
      ['a table whose rows do not match', { text: '| Uno | Dos |\n| --- | --- |\n| Hola |' }, 'text', 'TABLE_ROW_LENGTH'],
      ['too many images', { text: imagesText(MAX_ARTICLE_IMAGES + 1) }, 'text', 'TOO_MANY_IMAGES'],
      ['a video in its text', { text: `![Hola](video:${VIDEO_A})` }, 'text', 'VIDEO_NOT_ALLOWED'],
      ['a video that is not an id', { video: { id: 'Hola', coverId: null } }, 'video', 'INVALID'],
      ['a cover that is not an id', { video: { id: VIDEO_A, coverId: 'Hola' } }, 'video', 'INVALID'],
      ['subtitles that are not an id', { captionsId: 'Hola' }, 'captions', 'INVALID'],
      ['a screen without its address', { screen: { name: 'Hola', url: '' } }, 'screen.url', 'REQUIRED'],
      ['a screen without its name', { screen: { name: ' ', url: 'https://example.test/Hola' } }, 'screen.name', 'REQUIRED'],
      ['a screen whose name is too long', { screen: { name: 'a'.repeat(MAX_SCREEN_NAME + 1), url: 'https://example.test' } }, 'screen.name', 'TOO_LONG'],
      ['a screen whose address is too long', { screen: { name: 'Uno', url: `https://example.test/${'a'.repeat(MAX_SCREEN_URL)}` } }, 'screen.url', 'TOO_LONG'],
      ['a screen that runs something', { screen: { name: 'Uno', url: 'javascript:alert("Hola")' } }, 'screen.url', 'INVALID'],
      ['a screen without encryption', { screen: { name: 'Uno', url: 'http://example.test/Hola' } }, 'screen.url', 'INVALID'],
      ['a screen with a password in its address', { screen: { name: 'Uno', url: 'https://ana:Hola@example.test' } }, 'screen.url', 'INVALID'],
      ['a topic that is not an id', { topicIds: ['clave'] }, 'topicIds', 'INVALID'],
      ['too many topics', { topicIds: Array.from({ length: MAX_ARTICLE_TOPICS + 1 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`) }, 'topicIds', 'TOO_LONG'],
      ['a language it does not know', { language: 'xx' as 'es' }, 'language', 'INVALID'],
    ])('refuses %s, naming the field and never what was written', (_name, overrides, field, reason) => {
      const error = expectErr(Article.create({ productId: PRODUCT, content: content(overrides) }, ctx()), InvalidArticleError);
      expect(error).toMatchObject({ field, reason });
      expect(error.message).not.toContain('Hola');
    });

    it('takes a table, a callout and as many images as it may show, and names each once', () => {
      const text = `| Plan | Precio |\n| --- | --- |\n| Uno | ![Foto](attachment:${IMAGE_B.toUpperCase()}) |\n\n> [!TIP]\n> Mira ![esto](attachment:${IMAGE_A}) y ![otra vez](attachment:${IMAGE_B})`;
      expect(created({ text }).toSnapshot().draft?.text).toBe(text);
      expect(articleFileIdsOf({ text })).toEqual({ image: [IMAGE_B, IMAGE_A], video: [], captions: [] });
      expect(articleFileIdsOf({ text: '' })).toEqual({ image: [], video: [], captions: [] });
      expect(created({ text: imagesText(MAX_ARTICLE_IMAGES) }).fileIdsIn().image).toHaveLength(MAX_ARTICLE_IMAGES);
    });

    it('names the files it is, or would be, published with', () => {
      const article = created({ text: `![Foto](attachment:${IMAGE_A})` });
      expect(article.fileIdsIn()).toEqual({ image: [IMAGE_A], video: [], captions: [] });
      expectOk(article.publish(ctx()));
      expect(article.fileIdsIn()).toEqual({ image: [IMAGE_A], video: [], captions: [] });
      expectOk(article.saveDraft(content({ video: { id: VIDEO_A, coverId: IMAGE_B } }), ctx()));
      expect(article.fileIdsIn()).toEqual({ image: [IMAGE_B], video: [VIDEO_A], captions: [] });
    });

    it('refuses a product that is not an id', () => {
      expect(expectErr(Article.create({ productId: 'mesa', content: content() }, ctx()), InvalidArticleError)).toMatchObject({ field: 'productId', reason: 'INVALID' });
    });
  });

  describe('publish', () => {
    it('shows the draft to the customers as version 1 and leaves no draft', () => {
      const article = created();
      clock.advance({ seconds: 60 });
      expectOk(article.publish(ctx(LUIS)));
      expect(article.toSnapshot()).toMatchObject({ status: 'PUBLISHED', draft: null, lastNumber: 1, published: { number: 1, content: content(), publishedAt: clock.now(), publishedBy: LUIS } });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_PUBLISHED, payload: { articleId: article.id, productId: PRODUCT, number: 1 } });
      expect(knowledgeEventSchemas[ARTICLE_PUBLISHED].safeParse(event?.payload).success).toBe(true);
    });

    it.each<[string, Partial<ArticleDraft>, string]>([
      ['a summary', { summary: '' }, 'summary'],
      ['a text', { text: '  \n ' }, 'text'],
    ])('needs %s', (_name, overrides, field) => {
      const article = created(overrides);
      expect(expectErr(article.publish(ctx()), InvalidArticleError)).toMatchObject({ field, reason: 'REQUIRED' });
      expect(article.toSnapshot().status).toBe('DRAFT');
      expect(article.pullEvents()).toEqual([]);
    });

    it('remembers its last publication with a change that matters to who had completed it (ADR-0170 §5)', () => {
      const article = published();
      const republish = (title: string, options?: { readonly changeMatters: boolean }): number => {
        expectOk(article.saveDraft(content({ title }), ctx()));
        expectOk(article.publish(ctx(), options));
        return article.toSnapshot().mattersSince;
      };
      expect([article.toSnapshot().mattersSince, republish('Dos'), republish('Tres', { changeMatters: true }), republish('Cuatro', { changeMatters: false }), republish('Cinco')]).toEqual([0, 0, 3, 3, 3]);
      expectOk(article.archive(ctx()));
      expectOk(article.restore(ctx()));
      expect(republish('Seis')).toBe(3);
    });

    it('refuses to publish again what is already published', () => {
      expectErr(published().publish(ctx()), ArticleWithoutChangesError);
    });

    it('refuses an archived article: it is restored first', () => {
      const article = published();
      expectOk(article.archive(ctx()));
      expectErr(article.publish(ctx()), ArticleArchivedError);
    });
  });

  describe('saveDraft', () => {
    it('leaves the published version as the customers read it until the new one is published', () => {
      const article = published();
      expectOk(article.saveDraft(content({ title: 'Cambiar tu clave' }), ctx(LUIS)));
      expect(article.toSnapshot()).toMatchObject({ status: 'PUBLISHED', draft: { title: 'Cambiar tu clave' }, published: { number: 1, content: { title: 'Cómo cambiar la clave' } }, updatedBy: LUIS });
      expect(typesOf(article)).toEqual([ARTICLE_UPDATED]);
      expectOk(article.publish(ctx()));
      expect(article.toSnapshot()).toMatchObject({ draft: null, lastNumber: 2, published: { number: 2, content: { title: 'Cambiar tu clave' } } });
    });

    it('records nothing when nothing changed', () => {
      const article = created();
      expectOk(article.saveDraft(content(), ctx(LUIS)));
      expect(article.pullEvents()).toEqual([]);
      expect(article.toSnapshot().updatedBy).toBe(ANA);
    });

    it('leaves no draft when it is written back as it is published', () => {
      const article = published();
      expectOk(article.saveDraft(content({ title: 'Otro' }), ctx()));
      expectOk(article.saveDraft(content(), ctx()));
      expect(article.toSnapshot().draft).toBeNull();
    });

    it('refuses a content that breaks a rule, and an archived article', () => {
      const article = published();
      expect(expectErr(article.saveDraft(content({ title: '' }), ctx()), InvalidArticleError)).toMatchObject({ field: 'title' });
      expectOk(article.archive(ctx()));
      expectErr(article.saveDraft(content({ title: 'Otro' }), ctx()), ArticleArchivedError);
    });
  });

  describe('discardDraft', () => {
    it('goes back to what the customers read', () => {
      const article = published();
      expectOk(article.saveDraft(content({ title: 'Otro' }), ctx()));
      article.pullEvents();
      expectOk(article.discardDraft(ctx()));
      expect(article.toSnapshot()).toMatchObject({ status: 'PUBLISHED', draft: null });
      expect(typesOf(article)).toEqual([ARTICLE_DRAFT_DISCARDED]);
    });

    it('refuses an article with nothing to go back to: never published, or without changes', () => {
      expectErr(created().discardDraft(ctx()), ArticleWithoutChangesError);
      expectErr(published().discardDraft(ctx()), ArticleWithoutChangesError);
    });
  });

  describe('archive and restore', () => {
    it('takes the article away from the customers and keeps its content as the draft', () => {
      const article = published();
      expectOk(article.archive(ctx()));
      expect(article.toSnapshot()).toMatchObject({ status: 'ARCHIVED', published: null, draft: content(), lastNumber: 1 });
      expect(typesOf(article)).toEqual([ARTICLE_ARCHIVED]);
    });

    it('keeps the unpublished changes when there are any', () => {
      const article = published();
      expectOk(article.saveDraft(content({ title: 'Otro' }), ctx()));
      expectOk(article.archive(ctx()));
      expect(article.toSnapshot().draft).toMatchObject({ title: 'Otro' });
    });

    it('comes back as a draft, so an editor reads it before the customers do, and its versions go on counting', () => {
      const article = published();
      expectOk(article.archive(ctx()));
      article.pullEvents();
      expectOk(article.restore(ctx()));
      expect(article.toSnapshot()).toMatchObject({ status: 'DRAFT', published: null, draft: content() });
      expect(typesOf(article)).toEqual([ARTICLE_RESTORED]);
      expectOk(article.publish(ctx()));
      expect(article.toSnapshot().published?.number).toBe(2);
    });

    it('refuses to archive twice, and to restore what is not archived', () => {
      const article = created();
      expectErr(article.restore(ctx()), ArticleNotArchivedError);
      expectOk(article.archive(ctx()));
      expectErr(article.archive(ctx()), ArticleArchivedError);
    });
  });

  describe('validity (ADR-0170 §3)', () => {
    it('is in the charge of whoever wrote it first, and has nothing to review until the customers read it', () => {
      expect(created().toSnapshot()).toMatchObject({ ownerId: ANA, reviewOn: null });
    });

    it('is reviewed six months after each publication', () => {
      const article = created();
      expectOk(article.publish(ctx(LUIS)));
      expect(article.toSnapshot()).toMatchObject({ ownerId: ANA, reviewOn: '2027-06-24' });
      expectOk(article.changeReview({ ownerId: LUIS, reviewOn: '2027-01-10' }, ctx()));
      expectOk(article.saveDraft(content({ title: 'Otra' }), ctx()));
      expectOk(article.publish(ctx()));
      expect(article.toSnapshot()).toMatchObject({ ownerId: LUIS, reviewOn: '2027-06-24' });
    });

    it('goes on for six months from the day somebody says it is still valid, without a new version nor an edit', () => {
      const article = published();
      const before = article.toSnapshot();
      const later = new DefaultDomainContextFactory(new FakeClock(new Date('2027-08-31T10:00:00.000Z')), new FakeIdGenerator()).create({ actor: agent(LUIS) });
      expectOk(article.renew(later));
      expect(article.toSnapshot()).toEqual({ ...before, reviewOn: '2028-02-29' });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_RENEWED, payload: { articleId: article.id, productId: PRODUCT, reviewOn: '2028-02-29' } });
      expect(knowledgeEventSchemas[ARTICLE_RENEWED].safeParse(event?.payload).success).toBe(true);
    });

    it('records nothing when it is renewed twice on the same day', () => {
      const article = published();
      expectOk(article.renew(ctx()));
      expect(typesOf(article)).toEqual([]);
    });

    it('renews only what the customers read', () => {
      expectErr(created().renew(ctx()), ArticleNotPublishedError);
      const archived = published();
      expectOk(archived.archive(ctx()));
      expect(archived.toSnapshot()).toMatchObject({ ownerId: ANA, reviewOn: null });
      expectErr(archived.renew(ctx()), ArticleNotPublishedError);
    });

    it('takes another person in charge and another date, and records both without touching who edited it', () => {
      const article = published();
      const { updatedAt, updatedBy } = article.toSnapshot();
      expectOk(article.changeReview({ ownerId: LUIS.toUpperCase(), reviewOn: '2027-03-01' }, ctx(LUIS)));
      expect(article.toSnapshot()).toMatchObject({ ownerId: LUIS, reviewOn: '2027-03-01', updatedAt, updatedBy });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_REVIEW_CHANGED, payload: { articleId: article.id, productId: PRODUCT, ownerId: LUIS, reviewOn: '2027-03-01' } });
      expect(knowledgeEventSchemas[ARTICLE_REVIEW_CHANGED].safeParse(event?.payload).success).toBe(true);
      expectOk(article.changeReview({ ownerId: LUIS, reviewOn: '2027-03-01' }, ctx()));
      expect(typesOf(article)).toEqual([]);
    });

    it('gives a draft a person in charge and no date', () => {
      const article = created();
      expectOk(article.changeReview({ ownerId: LUIS, reviewOn: null }, ctx()));
      expect(article.toSnapshot()).toMatchObject({ ownerId: LUIS, reviewOn: null });
      expect(expectErr(article.changeReview({ ownerId: LUIS, reviewOn: '2027-03-01' }, ctx()), InvalidArticleError)).toMatchObject({ field: 'reviewOn', reason: 'INVALID' });
    });

    it.each([
      ['no date', null, 'REQUIRED'],
      ['today', '2026-12-24', 'INVALID'],
      ['a day that passed', '2026-12-01', 'INVALID'],
      ['more than two years', '2028-12-25', 'INVALID'],
      ['a day that does not exist', '2027-02-30', 'INVALID'],
      ['what is not a day', 'mañana', 'INVALID'],
    ])('refuses %s for a published article', (_name, reviewOn, reason) => {
      expect(expectErr(published().changeReview({ ownerId: ANA, reviewOn }, ctx()), InvalidArticleError)).toMatchObject({ field: 'reviewOn', reason });
    });

    it('takes tomorrow and two years from now', () => {
      for (const reviewOn of ['2026-12-25', '2028-12-24']) expectOk(published().changeReview({ ownerId: ANA, reviewOn }, ctx()));
    });

    it('refuses a person that is not an id, and an archived article', () => {
      expect(expectErr(published().changeReview({ ownerId: 'Ana', reviewOn: '2027-03-01' }, ctx()), InvalidArticleError)).toMatchObject({ field: 'ownerId', reason: 'INVALID' });
      const archived = published();
      expectOk(archived.archive(ctx()));
      expectErr(archived.changeReview({ ownerId: ANA, reviewOn: null }, ctx()), ArticleArchivedError);
    });

    it.each([
      ['2027-06-25', '2027-06-24', 'OVERDUE'],
      ['2027-06-24', '2027-06-24', 'DUE'],
      ['2027-06-10', '2027-06-24', 'DUE'],
      ['2027-06-09', '2027-06-24', 'CURRENT'],
    ])('on %s, a review on %s is %s', (today, reviewOn, state) => {
      expect(reviewStateOf(reviewOn, new Date(`${today}T12:00:00.000Z`))).toBe(state);
    });
  });

  describe('forgetTopic (ADR-0115 §2: a deleted topic leaves the articles that name it)', () => {
    it('leaves the published version and the draft, without publishing anything', () => {
      const article = published({ topicIds: [TOPIC_A, TOPIC_B] });
      expectOk(article.saveDraft(content({ title: 'Otro', topicIds: [TOPIC_B, TOPIC_A] }), ctx()));
      article.pullEvents();
      article.forgetTopic(TOPIC_A.toUpperCase(), ctx(LUIS));
      expect(article.toSnapshot()).toMatchObject({ draft: { topicIds: [TOPIC_B] }, published: { number: 1, content: { topicIds: [TOPIC_B] } }, lastNumber: 1, updatedBy: ANA });
      expect(typesOf(article)).toEqual([ARTICLE_UPDATED]);
    });

    it('leaves no pending changes when the topic was all the draft changed', () => {
      const article = published({ topicIds: [TOPIC_B] });
      expectOk(article.saveDraft(content({ topicIds: [TOPIC_B, TOPIC_A] }), ctx()));
      article.forgetTopic(TOPIC_A, ctx(LUIS));
      expect(article.toSnapshot()).toMatchObject({ status: 'PUBLISHED', draft: null, published: { number: 1, content: { topicIds: [TOPIC_B] } } });
    });

    it('records nothing for a topic it does not name', () => {
      const article = published();
      article.forgetTopic(TOPIC_B, ctx());
      expect(article.pullEvents()).toEqual([]);
    });
  });

  it('puts nothing that was written in its events', () => {
    const article = expectOk(Article.create({ productId: PRODUCT, content: content() }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(article.archive(ctx()));
    const events = JSON.stringify(article.pullEvents().map((event) => event.payload));
    expect(events).not.toContain('clave');
  });

  it('reads back what it stored', () => {
    const article = published();
    expect(Article.fromSnapshot(article.toSnapshot()).toSnapshot()).toEqual(article.toSnapshot());
  });
});
