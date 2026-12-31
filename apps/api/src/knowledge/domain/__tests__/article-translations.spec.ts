import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ArticleArchivedError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from '../article.errors.js';
import { Article, ARTICLE_TRANSLATION_CONFIRMED, ARTICLE_TRANSLATION_DRAFT_DISCARDED, ARTICLE_TRANSLATION_PUBLISHED, ARTICLE_TRANSLATION_UPDATED, ARTICLE_TRANSLATION_WITHDRAWN, MAX_ARTICLE_TITLE } from '../article.js';
import type { ArticleContent } from '../article.js';
import { isOutdated } from '../article-translation.js';
import type { ArticleTranslation, TranslationContent } from '../article-translation.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const IMAGE_ES = '00000000-0000-7000-8000-0000000000f1';
const IMAGE_EN = '00000000-0000-7000-8000-0000000000f2';
const CAPTIONS_ES = '00000000-0000-7000-8000-0000000000b1';
const CAPTIONS_EN = '00000000-0000-7000-8000-0000000000b2';

const clock = new FakeClock(new Date('2026-12-26T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (agentId = ANA) => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] }, correlationId: 'corr-1' });

const spanish = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [TOPIC], language: 'es', video: null, captionsId: null, audioId: null, screen: null, ...overrides });
const english = (overrides: Partial<TranslationContent> = {}): TranslationContent => ({ title: 'Change the password', summary: 'The steps.', text: '# Steps', captionsId: null, audioId: null, screen: null, ...overrides });

const draft = (overrides: Partial<ArticleContent> = {}): Article => {
  const article = expectOk(Article.create({ productId: PRODUCT, content: spanish(overrides) }, ctx()));
  article.pullEvents();
  return article;
};
const published = (overrides: Partial<ArticleContent> = {}): Article => {
  const article = draft(overrides);
  expectOk(article.publish(ctx()));
  article.pullEvents();
  return article;
};
/** Published in Spanish (1) and in English (2). */
const inBoth = (): Article => {
  const article = published();
  expectOk(article.saveTranslation('en', english(), ctx()));
  expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
  article.pullEvents();
  return article;
};
/** The Spanish text changes and is published again. */
const publishAgain = (article: Article, options: { readonly changeMatters?: boolean } = {}): void => {
  expectOk(article.saveDraft(spanish({ text: `# Pasos ${article.toSnapshot().lastNumber}` }), ctx()));
  expectOk(article.publish(ctx(), options));
};
const translationOf = (article: Article): ArticleTranslation | undefined => article.toSnapshot().translations.find(({ language }) => language === 'en');
/** As the repository loads it again after saving it. */
const reloaded = (article: Article): Article => Article.fromSnapshot({ ...article.toSnapshot(), version: article.version + 1 });

/** ADR-0172 §1, §4: an article has an original language, and a version in another one is written and published apart. */
describe('the translations of an article', () => {
  describe('writing one', () => {
    it('keeps it as a draft beside the original, which stays as it is, and says who wrote it', () => {
      const article = published();
      const before = article.toSnapshot();
      expectOk(article.saveTranslation('en', english({ title: '  Change the password ' }), ctx(LUIS)));
      expect(translationOf(article)).toMatchObject({ language: 'en', draft: english(), published: null, basedOn: 0, mattersSince: 0 });
      expect(article.toSnapshot()).toMatchObject({ draft: null, published: before.published, status: 'PUBLISHED', updatedBy: LUIS });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_TRANSLATION_UPDATED, payload: { articleId: article.id, productId: PRODUCT, language: 'en' } });
      expect(knowledgeEventSchemas[ARTICLE_TRANSLATION_UPDATED].safeParse(event?.payload).success).toBe(true);
    });

    it('may be written before the original is published', () => {
      const article = draft();
      expectOk(article.saveTranslation('en', english(), ctx()));
      expect(translationOf(article)?.draft).toEqual(english());
    });

    it('may be left half written, but needs a title, and follows the rules of an article', () => {
      const article = published();
      expectOk(article.saveTranslation('en', english({ summary: '', text: '' }), ctx()));
      expect(expectErr(article.saveTranslation('en', english({ title: ' ' }), ctx()), InvalidArticleError)).toMatchObject({ field: 'title', reason: 'REQUIRED' });
      expect(expectErr(article.saveTranslation('en', english({ title: 'a'.repeat(MAX_ARTICLE_TITLE + 1) }), ctx()), InvalidArticleError)).toMatchObject({ field: 'title', reason: 'TOO_LONG' });
    });

    it('is not one in the language of the original, neither of its draft nor of what is published', () => {
      expect(expectErr(published().saveTranslation('es', english(), ctx()), InvalidArticleError)).toMatchObject({ field: 'language', reason: 'INVALID' });
      const changing = published();
      expectOk(changing.saveDraft(spanish({ language: 'en' }), ctx()));
      expect(expectErr(changing.saveTranslation('en', english(), ctx()), InvalidArticleError)).toMatchObject({ field: 'language' });
      expect(expectErr(changing.saveTranslation('es', english(), ctx()), InvalidArticleError)).toMatchObject({ field: 'language' });
    });

    it('changes nothing, and records nothing, when it is what was already there; written back as it is published, there is no draft left', () => {
      const article = inBoth();
      expectOk(article.saveTranslation('en', english(), ctx()));
      expect(article.pullEvents()).toEqual([]);
      expectOk(article.saveTranslation('en', english({ text: 'Other' }), ctx()));
      expectOk(article.saveTranslation('en', english(), ctx()));
      expect(translationOf(article)?.draft).toBeNull();
    });

    it('keeps the language of the original while there is a translation', () => {
      const article = published();
      expectOk(article.saveTranslation('en', english(), ctx()));
      expect(expectErr(article.saveDraft(spanish({ language: 'en' }), ctx()), InvalidArticleError)).toMatchObject({ field: 'language', reason: 'INVALID' });
      expectOk(article.discardTranslation('en', ctx()));
      expectOk(article.saveDraft(spanish({ language: 'en' }), ctx()));
    });

    it('is refused while the article is archived', () => {
      const article = published();
      expectOk(article.archive(ctx()));
      expectErr(article.saveTranslation('en', english(), ctx()), ArticleArchivedError);
    });
  });

  describe('publishing one', () => {
    it('takes the next number of the article, says which publication of the original it is, and renews nothing', () => {
      const article = published();
      const { reviewOn, published: original } = article.toSnapshot();
      expectOk(article.saveTranslation('en', english(), ctx()));
      article.pullEvents();
      clock.advance({ minutes: 60 * 24 * 40 });
      expectOk(article.publishTranslation('en', { original: 1 }, ctx(LUIS)));
      expect(translationOf(article)).toMatchObject({ draft: null, basedOn: 1, mattersSince: 0, published: { number: 2, content: english(), publishedAt: clock.now(), publishedBy: LUIS } });
      expect(article.toSnapshot()).toMatchObject({ lastNumber: 2, mattersSince: 0, reviewOn, published: original });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_TRANSLATION_PUBLISHED, payload: { language: 'en', number: 2 } });
      expect(knowledgeEventSchemas[ARTICLE_TRANSLATION_PUBLISHED].safeParse(event?.payload).success).toBe(true);
    });

    it('needs the original published, a draft, a summary and a text', () => {
      const early = draft();
      expectOk(early.saveTranslation('en', english(), ctx()));
      expectErr(early.publishTranslation('en', { original: 0 }, ctx()), ArticleNotPublishedError);
      const article = published();
      expectErr(article.publishTranslation('en', { original: 1 }, ctx()), ArticleWithoutChangesError);
      expectOk(article.saveTranslation('en', english({ summary: '' }), ctx()));
      expect(expectErr(article.publishTranslation('en', { original: 1 }, ctx()), InvalidArticleError)).toMatchObject({ field: 'summary', reason: 'REQUIRED' });
      expectOk(article.saveTranslation('en', english({ text: '' }), ctx()));
      expect(expectErr(article.publishTranslation('en', { original: 1 }, ctx()), InvalidArticleError)).toMatchObject({ field: 'text', reason: 'REQUIRED' });
    });

    it('says apart for each language whether its change matters to who had completed it', () => {
      const article = inBoth();
      publishAgain(article, { changeMatters: true });
      expect([article.toSnapshot().mattersSince, translationOf(article)?.mattersSince]).toEqual([3, 0]);
      expectOk(article.saveTranslation('en', english({ text: '# Steps 2' }), ctx()));
      expectOk(article.publishTranslation('en', { original: 3, changeMatters: true }, ctx()));
      expect([article.toSnapshot().mattersSince, translationOf(article)?.mattersSince]).toEqual([3, 4]);
    });
  });

  describe('«Por actualizar»', () => {
    const outdated = (article: Article): boolean => isOutdated(article.toSnapshot(), translationOf(article) as ArticleTranslation);

    it('is a published translation of an earlier publication of the original, until it is published again', () => {
      const article = inBoth();
      expect(outdated(article)).toBe(false);
      publishAgain(article);
      expect(outdated(article)).toBe(true);
      expectOk(article.saveTranslation('en', english({ text: '# Steps 2' }), ctx()));
      expect(outdated(article)).toBe(true);
      expectOk(article.publishTranslation('en', { original: 3 }, ctx()));
      expect(outdated(article)).toBe(false);
    });

    it('stays when the original was published again while somebody was translating what it said before', () => {
      const article = inBoth();
      publishAgain(article);
      expectOk(article.saveTranslation('en', english({ text: '# Steps 2' }), ctx()));
      expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
      expect(outdated(article)).toBe(true);
    });

    it('is not a draft that nobody reads, nor a change of the original that is not published', () => {
      const article = published();
      expectOk(article.saveTranslation('en', english(), ctx()));
      expect(outdated(article)).toBe(false);
      const both = inBoth();
      expectOk(both.saveDraft(spanish({ text: '# Otro' }), ctx()));
      expect(outdated(both)).toBe(false);
    });

    it('goes with «Sigue al día», which publishes nothing and changes nobody who wrote it', () => {
      const article = inBoth();
      publishAgain(article);
      article.pullEvents();
      const { lastNumber, updatedAt } = article.toSnapshot();
      clock.advance({ minutes: 5 });
      expectOk(article.confirmTranslation('en', { original: 3 }, ctx(LUIS)));
      expect(outdated(article)).toBe(false);
      expect(article.toSnapshot()).toMatchObject({ lastNumber, updatedAt });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_TRANSLATION_CONFIRMED, payload: { language: 'en' } });
      expect(knowledgeEventSchemas[ARTICLE_TRANSLATION_CONFIRMED].safeParse(event?.payload).success).toBe(true);
      expectOk(article.confirmTranslation('en', { original: 3 }, ctx()));
      expect(article.pullEvents()).toEqual([]);
    });

    it('cannot be taken off what is not published', () => {
      const article = published();
      expectErr(article.confirmTranslation('en', { original: 1 }, ctx()), ArticleNotPublishedError);
      expectOk(article.saveTranslation('en', english(), ctx()));
      expectErr(article.confirmTranslation('en', { original: 1 }, ctx()), ArticleNotPublishedError);
    });
  });

  describe('taking one away', () => {
    it('discards the changes of a published one, and the whole of one nobody published', () => {
      const article = inBoth();
      expectErr(article.discardTranslation('en', ctx()), ArticleWithoutChangesError);
      expectOk(article.saveTranslation('en', english({ text: 'Other' }), ctx()));
      article.pullEvents();
      expectOk(article.discardTranslation('en', ctx()));
      expect(translationOf(article)).toMatchObject({ draft: null, published: { number: 2 } });
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_TRANSLATION_DRAFT_DISCARDED, payload: { language: 'en' } });
      expect(knowledgeEventSchemas[ARTICLE_TRANSLATION_DRAFT_DISCARDED].safeParse(event?.payload).success).toBe(true);
      const unread = published();
      expectOk(unread.saveTranslation('en', english(), ctx()));
      expectOk(unread.discardTranslation('en', ctx()));
      expect(unread.toSnapshot().translations).toEqual([]);
    });

    it('takes none away from an archived article, whose words are all kept', () => {
      const article = inBoth();
      expectOk(article.archive(ctx()));
      expectErr(article.discardTranslation('en', ctx()), ArticleArchivedError);
      expect(translationOf(article)).toMatchObject({ draft: english() });
    });

    it('withdraws a published one and keeps what it said as its draft; the original stays', () => {
      const article = inBoth();
      expectOk(article.withdrawTranslation('en', ctx()));
      expect(translationOf(article)).toMatchObject({ draft: english(), published: null });
      expect(article.isPublished).toBe(true);
      const [event] = article.pullEvents();
      expect(event).toMatchObject({ type: ARTICLE_TRANSLATION_WITHDRAWN, payload: { language: 'en' } });
      expect(knowledgeEventSchemas[ARTICLE_TRANSLATION_WITHDRAWN].safeParse(event?.payload).success).toBe(true);
      expectErr(article.withdrawTranslation('en', ctx()), ArticleNotPublishedError);
    });

    it('goes with the article when it is archived, and comes back as a draft', () => {
      const article = inBoth();
      expectOk(article.archive(ctx()));
      expect(translationOf(article)).toMatchObject({ draft: english(), published: null });
      expectOk(article.restore(ctx()));
      expectOk(article.publish(ctx()));
      expect(translationOf(article)).toMatchObject({ draft: english(), published: null });
    });
  });

  it('shows a customer the language they read in, and the original when it is not published in it (ADR-0172 §2)', () => {
    const article = inBoth();
    expect(article.publishedLanguages).toEqual(['es', 'en']);
    expect(article.publishedIn('en')).toMatchObject({ number: 2, content: { ...english(), topicIds: [TOPIC], language: 'en' } });
    for (const language of ['es', undefined] as const) expect(article.publishedIn(language)).toMatchObject({ number: 1, content: spanish() });
    expectOk(article.withdrawTranslation('en', ctx()));
    expect(article.publishedLanguages).toEqual(['es']);
    expect(article.publishedIn('en')).toMatchObject({ number: 1, content: { language: 'es' } });
    expect([draft().publishedIn('en'), draft().publishedLanguages]).toEqual([null, []]);
  });

  it('has the subtitles of its own language, which stay when nothing is said of them and are published with its words (ADR-0179 §5)', () => {
    const article = published({ captionsId: CAPTIONS_ES });
    const unsaid = { title: 'Change the password', summary: 'The steps.', text: '# Steps' };
    expectOk(article.saveTranslation('en', unsaid, ctx()));
    expect(translationOf(article)?.draft?.captionsId).toBeNull();
    expectOk(article.saveTranslation('en', { ...unsaid, captionsId: CAPTIONS_EN.toUpperCase() }, ctx()));
    expectOk(article.saveTranslation('en', { ...unsaid, title: 'Another' }, ctx()));
    expect([translationOf(article)?.draft, article.fileIdsIn('en').captions]).toEqual([english({ title: 'Another', captionsId: CAPTIONS_EN }), [CAPTIONS_EN]]);
    expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
    expect([article.publishedIn('en')?.content.captionsId, article.publishedIn('es')?.content.captionsId]).toEqual([CAPTIONS_EN, CAPTIONS_ES]);
    article.pullEvents();
    expectOk(article.saveTranslation('en', { ...unsaid, title: 'Another', captionsId: null, audioId: null }, ctx()));
    expect([translationOf(article)?.draft?.captionsId, article.pullEvents().map(({ type }) => type)]).toEqual([null, [ARTICLE_TRANSLATION_UPDATED]]);
    expect(expectErr(article.saveTranslation('en', { ...unsaid, audioId: 'Hola' }, ctx()), InvalidArticleError)).toMatchObject({ field: 'audio', reason: 'INVALID' });
    expect(expectErr(article.saveTranslation('en', { ...unsaid, captionsId: 'Hola' }, ctx()), InvalidArticleError)).toMatchObject({ field: 'captions', reason: 'INVALID' });
  });

  it('names the screen it explains in its own words, which stay when nothing is said of them (ADR-0189)', () => {
    const [documentos, documents] = [{ name: 'Documentos', url: 'https://app.example.test/es/documents' }, { name: 'Documents', url: 'https://app.example.test/en/documents' }];
    const unsaid = { title: 'Change the password', summary: 'The steps.', text: '# Steps' };
    const article = published({ screen: documentos });
    expectOk(article.saveTranslation('en', unsaid, ctx()));
    expect(translationOf(article)?.draft?.screen).toBeNull();
    expectOk(article.saveTranslation('en', { ...unsaid, screen: documents }, ctx()));
    expectOk(article.saveTranslation('en', { ...unsaid, title: 'Another' }, ctx()));
    expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
    expect((['es', 'en'] as const).map((language) => article.publishedIn(language)?.content.screen)).toEqual([documentos, documents]);
    expect(expectErr(article.saveTranslation('en', { ...unsaid, screen: { name: 'Hola', url: '' } }, ctx()), InvalidArticleError)).toMatchObject({ field: 'screen.url', reason: 'REQUIRED' });
  });

  it('names the files of each language apart', () => {
    const article = published({ text: `![Uno](attachment:${IMAGE_ES})` });
    expectOk(article.saveTranslation('en', english({ text: `![One](attachment:${IMAGE_EN})` }), ctx()));
    expect([article.fileIdsIn(), article.fileIdsIn('en')]).toEqual([{ image: [IMAGE_ES], video: [], captions: [] }, { image: [IMAGE_EN], video: [], captions: [] }]);
    expect(published().fileIdsIn('en')).toEqual({ image: [], video: [], captions: [] });
  });

  /** ADR-0172 §4: two people at once, one in each language. */
  describe('who changed it since', () => {
    it('is asked of each language apart', () => {
      const read = reloaded(inBoth());
      const { version } = read;
      expect([read.changedSince(version), read.changedSince(version, 'en')]).toEqual([false, false]);
      expectOk(read.saveTranslation('en', english({ text: 'Other' }), ctx()));
      const later = reloaded(read);
      expect([later.changedSince(version), later.changedSince(version, 'en')]).toEqual([false, true]);
      expectOk(later.saveDraft(spanish({ text: '# Otro' }), ctx()));
      const last = reloaded(later);
      expect([last.changedSince(later.version), last.changedSince(later.version, 'en')]).toEqual([true, false]);
    });

    it('is anybody who archives the article, and a version nobody could have read', () => {
      const read = reloaded(inBoth());
      const { version } = read;
      expectOk(read.archive(ctx()));
      expect(reloaded(read).changedSince(version, 'en')).toBe(true);
      expect(read.changedSince(version + 5)).toBe(true);
    });

    it('is whoever discarded the whole translation, for who was writing it; whoever read it after may begin another', () => {
      const read = reloaded(published());
      expectOk(read.saveTranslation('en', english(), ctx()));
      const written = reloaded(read);
      expectOk(written.discardTranslation('en', ctx()));
      const without = reloaded(written);
      expect([without.changedSince(written.version, 'en'), without.changedSince(written.version), without.changedSince(without.version, 'en')]).toEqual([true, false, false]);
    });

    it('is whoever begins the same translation first', () => {
      const read = reloaded(published());
      const { version } = read;
      expect(read.changedSince(version, 'en')).toBe(false);
      expectOk(read.saveTranslation('en', english(), ctx()));
      expect(reloaded(read).changedSince(version, 'en')).toBe(true);
    });
  });
});
