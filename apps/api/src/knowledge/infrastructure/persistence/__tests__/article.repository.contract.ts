import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { ArticleFileKind } from '../../../domain/article-file.js';
import type { ArticleEditingStore } from '../../../application/ports/article-editing.store.js';
import type { ArticleRepository, ArticleVersionRepository } from '../../../domain/article.repository.js';
import { ARTICLE_CREATED, ARTICLE_PUBLISHED, ARTICLE_REVIEW_CHANGED, Article } from '../../../domain/article.js';
import type { ArticleContent } from '../../../domain/article.js';

export interface ArticleStoreWorld {
  readonly articles: ArticleRepository;
  readonly versions: ArticleVersionRepository;
  readonly editing: ArticleEditingStore;
  reset(): Promise<void>;
  /** The events written with the articles, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const [SHOWN, PENDING, KEPT, NOWHERE, ELSEWHERE] = ['f1', 'f2', 'f3', 'f4', 'f5'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];
const naming = (id: string): Partial<ArticleContent> => ({ text: `![Foto](attachment:${id})` });
const ANA = '00000000-0000-7000-8000-0000000000e1';
const LUIS = '00000000-0000-7000-8000-0000000000e2';

/** The suite the in-memory and the Mongo stores of the articles must pass (ADR-0170 §1). */
export function articleStoreContract(make: () => Promise<ArticleStoreWorld>): void {
  let world: ArticleStoreWorld;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  const ctx = () =>
    contextOfCurrentTenant(
      new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] } }),
    );
  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-24T12:00:00.000Z'));
    world = await make();
    await world.reset();
  });

  const content = (overrides: Partial<ArticleContent> = {}): ArticleContent => ({ title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', topicIds: [TOPIC], language: 'es', video: null, captionsId: null, audioId: null, screen: null, ...overrides });
  const stored = async (overrides: Partial<ArticleContent> = {}, change?: (article: Article) => void, productId = PRODUCT): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: content(overrides) }, ctx()));
    change?.(article);
    expectOk(await world.articles.save(article));
    return article.id;
  };
  const load = async (id: string): Promise<Article> => (await world.articles.findById(id)).unwrap();

  it('stores a draft with its event and reads it back', async () => {
    const article = expectOk(Article.create({ productId: PRODUCT, content: content({ summary: '', text: '' }) }, ctx()));
    expectOk(await world.articles.save(article));
    expect((await load(article.id.toUpperCase())).toSnapshot()).toEqual({ ...article.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: ARTICLE_CREATED, payload: { articleId: article.id, productId: PRODUCT } }]);
  });

  it('stores who is in charge and the day of the review, and lists both', async () => {
    const id = await stored({}, (article) => expectOk(article.publish(ctx())));
    const article = await load(id);
    expect(article.toSnapshot()).toMatchObject({ ownerId: ANA, reviewOn: '2027-06-24' });
    expectOk(article.changeReview({ ownerId: LUIS, reviewOn: '2027-01-15' }, ctx()));
    expectOk(await world.articles.save(article));
    expect((await load(id)).toSnapshot()).toMatchObject({ ownerId: LUIS, reviewOn: '2027-01-15' });
    expect(await world.articles.listByProduct(PRODUCT)).toMatchObject([{ id, ownerId: LUIS, reviewOn: '2027-01-15' }]);
    expect((await world.events()).at(-1)).toEqual({ type: ARTICLE_REVIEW_CHANGED, payload: { articleId: id, productId: PRODUCT, ownerId: LUIS, reviewOn: '2027-01-15' } });
  });

  it('stores which publication had a change that matters to who had completed the article (ADR-0170 §5)', async () => {
    const id = await stored({}, (article) => expectOk(article.publish(ctx())));
    expect(await world.articles.listPublished(PRODUCT)).toMatchObject([{ id, number: 1, mattersSince: 0 }]);
    const article = await load(id);
    expectOk(article.saveDraft(content({ title: 'Otra' }), ctx()));
    expectOk(article.publish(ctx(), { changeMatters: true }));
    expectOk(await world.articles.save(article));
    expect((await load(id)).toSnapshot()).toMatchObject({ lastNumber: 2, mattersSince: 2 });
    expect(await world.articles.listPublished(PRODUCT)).toMatchObject([{ id, number: 2, mattersSince: 2 }]);
  });

  it('stores what is published beside the draft, and takes each away when it goes', async () => {
    const id = await stored({}, (article) => expectOk(article.publish(ctx())));
    const article = await load(id);
    expect(article.toSnapshot()).toMatchObject({ status: 'PUBLISHED', draft: null, lastNumber: 1, published: { number: 1, content: content(), publishedAt: clock.now(), publishedBy: ANA } });
    expectOk(article.saveDraft(content({ title: 'Otra', language: 'en' }), ctx()));
    expectOk(await world.articles.save(article));
    const changed = await load(id);
    expect(changed.toSnapshot()).toMatchObject({ version: 2, draft: { title: 'Otra', language: 'en' }, published: { content: { title: 'Cambiar la clave' } } });
    expectOk(changed.archive(ctx()));
    expectOk(await world.articles.save(changed));
    expect((await load(id)).toSnapshot()).toMatchObject({ status: 'ARCHIVED', published: null, draft: { title: 'Otra' } });
    expect((await world.events()).map((event) => event.type)).toContain(ARTICLE_PUBLISHED);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const id = await stored();
    const [first, second] = [await load(id), await load(id)];
    expectOk(first.saveDraft(content({ title: 'La primera' }), ctx()));
    expectOk(await world.articles.save(first));
    expectOk(second.saveDraft(content({ title: 'La segunda' }), ctx()));
    expectErr(await world.articles.save(second), ConcurrencyError);
    expect((await load(id)).toSnapshot().draft?.title).toBe('La primera');
    expect(await world.events()).toHaveLength(2);
  });

  it('finds nothing for an unknown id, a value that is not an id, or the article of another organization', async () => {
    const id = await stored();
    for (const unknown of [PRODUCT, 'nada', '']) expect((await world.articles.findById(unknown)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.articles.findById(id)).isNone()).toBe(true);
      expect(await world.articles.listByProduct(PRODUCT)).toEqual([]);
      expect(await world.articles.countByProduct(PRODUCT)).toBe(0);
      expect(await world.articles.idsNamingTopic(PRODUCT, TOPIC)).toEqual([]);
    });
  });

  it.each([[{ id: SHOWN, coverId: KEPT }], [{ id: SHOWN, coverId: null }]])('reads back its video, in the draft, in what is published and in a version (ADR-0179 §1)', async (video) => {
    const id = await stored({ video }, (article) => {
      expectOk(article.publish(ctx()));
      expectOk(article.saveDraft(content({ title: 'Otro', video }), ctx()));
    });
    const article = await load(id);
    expect([article.toSnapshot().draft?.video, article.published?.content.video]).toEqual([video, video]);
    await world.versions.add({ articleId: id, productId: PRODUCT, number: 1, content: content({ video }), publishedAt: clock.now(), publishedBy: ANA });
    expect((await world.versions.find(id, 1)).unwrap().content.video).toEqual(video);
  });

  it('lists the articles of the product without their texts, the last changed first, archived ones included', async () => {
    const first = await stored({ title: 'Uno' }, (article) => expectOk(article.publish(ctx())));
    clock.advance({ seconds: 1 });
    const second = await stored({ title: 'Dos' }, (article) => expectOk(article.archive(ctx())));
    await stored({ title: 'De otro' }, undefined, OTHER_PRODUCT);
    const head = { summary: 'Los pasos.', topicIds: [TOPIC], language: 'es', video: null };
    expect(await world.articles.listByProduct(PRODUCT.toUpperCase())).toEqual([
      { id: second, productId: PRODUCT, status: 'ARCHIVED', ownerId: ANA, reviewOn: null, translations: [], draft: { title: 'Dos', ...head }, published: null, updatedAt: clock.now(), updatedBy: ANA },
      {
        id: first, productId: PRODUCT, status: 'PUBLISHED', ownerId: ANA, reviewOn: '2027-06-24', translations: [], draft: null, updatedAt: new Date('2026-12-24T12:00:00.000Z'), updatedBy: ANA,
        published: { number: 1, publishedAt: new Date('2026-12-24T12:00:00.000Z'), publishedBy: ANA, content: { title: 'Uno', ...head } },
      },
    ]);
    expect(await world.articles.countByProduct(PRODUCT)).toBe(2);
    expect(await world.articles.listByProduct('nada')).toEqual([]);
    expect(await world.articles.countByProduct('nada')).toBe(0);
  });

  it('lists what the customers of the product read now, and gives its texts apart (ADR-0170 §4)', async () => {
    const video = { id: SHOWN, coverId: KEPT };
    const id = await stored({ title: 'Uno', video }, (article) => {
      expectOk(article.publish(ctx()));
      expectOk(article.saveDraft(content({ title: 'Un cambio', text: 'Otro texto' }), ctx()));
    });
    const draft = await stored({ title: 'Borrador' });
    const archived = await stored({ title: 'Archivado' }, (article) => {
      expectOk(article.publish(ctx()));
      expectOk(article.archive(ctx()));
    });
    const other = await stored({ title: 'De otro' }, (article) => expectOk(article.publish(ctx())), OTHER_PRODUCT);
    expect(await world.articles.listPublished(PRODUCT.toUpperCase())).toEqual([{ id, number: 1, mattersSince: 0, title: 'Uno', summary: 'Los pasos.', topicIds: [TOPIC], language: 'es', video, publishedAt: clock.now(), reviewOn: '2027-06-24', translations: [] }]);
    expect(await world.articles.publishedContents(PRODUCT, [id.toUpperCase(), draft, archived, other, 'nada'])).toEqual([{ id, number: 1, language: 'es', content: { title: 'Uno', summary: 'Los pasos.', text: '# Pasos', captionsId: null } }]);
    expect(await world.articles.publishedContents(PRODUCT, [])).toEqual([]);
    expect(await world.articles.listPublished('nada')).toEqual([]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.articles.listPublished(PRODUCT)).toEqual([]);
      expect(await world.articles.publishedContents(PRODUCT, [id])).toEqual([]);
    });
  });

  it('finds the articles that name a topic in the draft or in what is published (ADR-0115 §2)', async () => {
    const drafted = await stored({ title: 'Borrador' });
    const archived = await stored({ title: 'Archivado' }, (article) => expectOk(article.archive(ctx())));
    const changing = await stored({ title: 'Publicado' }, (article) => {
      expectOk(article.publish(ctx()));
      expectOk(article.saveDraft(content({ topicIds: [OTHER_TOPIC] }), ctx()));
    });
    await stored({ topicIds: [OTHER_TOPIC] });
    await stored({}, undefined, OTHER_PRODUCT);
    expect([...(await world.articles.idsNamingTopic(PRODUCT, TOPIC.toUpperCase()))].sort()).toEqual([drafted, archived, changing].sort());
    expect(await world.articles.idsNamingTopic(PRODUCT, 'nada')).toEqual([]);
  });

  const asVideo = (id: string): Partial<ArticleContent> => ({ video: { id, coverId: null } });
  const asCaptions = (captionsId: string): Partial<ArticleContent> => ({ captionsId });
  const asCover = (coverId: string): Partial<ArticleContent> => ({ video: { id: ELSEWHERE, coverId } });
  describe.each<[string, ArticleFileKind, (id: string) => Partial<ArticleContent>, (id: string) => Partial<ArticleContent>]>([
    ['images of its text', 'image', naming, asVideo],
    ['cover of its video', 'image', asCover, asVideo],
    ['video', 'video', asVideo, asCover],
    ['subtitles', 'captions', asCaptions, asVideo],
  ])('the %s', (_name, kind, showing, another) => {
    it('answers whether an article shows one to its readers now: never one only a draft, an archived article or another product names', async () => {
      const id = await stored(showing(SHOWN), (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveDraft(content(showing(PENDING)), ctx()));
      });
      await stored(showing(KEPT), (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.archive(ctx()));
      });
      await stored(another(NOWHERE), (article) => expectOk(article.publish(ctx()))); // of the other kind
      const shown = (fileId: string, productId = PRODUCT) => world.articles.publishesFile(productId, kind, fileId);
      expect(await shown(SHOWN.toUpperCase(), PRODUCT.toUpperCase())).toBe(true);
      for (const hidden of [PENDING, KEPT, NOWHERE, 'nada']) expect(await shown(hidden)).toBe(false);
      expect(await shown(SHOWN, OTHER_PRODUCT)).toBe(false);
      expect(await inTenant(OTHER_TENANT_ID, () => shown(SHOWN))).toBe(false);
      const article = await load(id);
      expectOk(article.publish(ctx()));
      expectOk(await world.articles.save(article));
      expect([await shown(SHOWN), await shown(PENDING)]).toEqual([false, true]);
    });

    it('says which ones the articles of a product, or their versions, still name', async () => {
      const all = [SHOWN, PENDING, KEPT, NOWHERE];
      const articleId = await stored(showing(SHOWN), (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveDraft(content(showing(PENDING)), ctx()));
      });
      await world.versions.add({ articleId, productId: PRODUCT, number: 1, content: content(showing(KEPT)), publishedAt: clock.now(), publishedBy: ANA });
      await stored(another(NOWHERE));
      expect([...(await world.articles.filesNamed(PRODUCT, kind, all))].sort()).toEqual([SHOWN, PENDING]);
      expect(await world.articles.filesNamed(PRODUCT, kind, [NOWHERE, SHOWN])).toEqual([SHOWN]);
      expect(await world.versions.filesNamed(PRODUCT, kind, all)).toEqual([KEPT]);
      for (const named of [world.articles, world.versions]) {
        expect(await named.filesNamed(OTHER_PRODUCT, kind, all)).toEqual([]);
        expect(await named.filesNamed(PRODUCT, kind, [])).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => named.filesNamed(PRODUCT, kind, all))).toEqual([]);
      }
    });
  });

  /** ADR-0172: what an article says in another language, stored beside the original. */
  describe('the translations of an article', () => {
    const english = { title: 'Change the password', summary: 'The steps.', text: `![One](attachment:${SHOWN})` };
    it('tells which subtitles each published text has, which are what its video says in that language (ADR-0187)', async () => {
      const id = await stored({ ...asVideo(SHOWN), captionsId: KEPT }, (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveTranslation('en', { ...english, captionsId: PENDING }, ctx()));
        expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
      });
      expect((await world.articles.publishedContents(PRODUCT, [id])).map(({ language, content: { captionsId } }) => [language, captionsId])).toEqual([['es', KEPT], ['en', PENDING]]);
    });

    it('name the screen they explain, each in its words, and so does each version (ADR-0189)', async () => {
      const [es, en] = [{ name: 'Documentos', url: 'https://app.example.test/es' }, { name: 'Documents', url: 'https://app.example.test/en' }];
      const id = await stored({ screen: es }, (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveTranslation('en', { ...english, screen: en }, ctx()));
        expectOk(article.saveDraft(content({ title: 'Otra', screen: null }), ctx()));
      });
      expect((await load(id)).toSnapshot()).toMatchObject({ draft: { screen: null }, published: { content: { screen: es } }, translations: [{ draft: { screen: en } }] });
    });

    it('may have the video heard in that language, which is a video its readers watch (ADR-0179 §6)', async () => {
      const [audio, pending] = [KEPT, PENDING];
      const id = await stored(asVideo(SHOWN), (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveTranslation('en', { ...english, audioId: audio }, ctx()));
        expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
        expectOk(article.saveTranslation('en', { ...english, audioId: pending }, ctx()));
      });
      expect((await load(id)).toSnapshot()).toMatchObject({ published: { content: { audioId: null } }, translations: [{ draft: { audioId: pending }, published: { content: { audioId: audio } } }] });
      expect([await world.articles.publishesFile(PRODUCT, 'video', audio), await world.articles.publishesFile(PRODUCT, 'video', pending)]).toEqual([true, false]);
      expect([...(await world.articles.filesNamed(PRODUCT, 'video', [SHOWN, audio, pending, NOWHERE]))].sort()).toEqual([SHOWN, audio, pending].sort());
    });

    const inBoth = (article: Article): void => {
      expectOk(article.publish(ctx()));
      expectOk(article.saveTranslation('en', english, ctx()));
      expectOk(article.publishTranslation('en', { original: 1 }, ctx()));
    };

    it('stores each with its draft and what is published of it, and reads them back', async () => {
      const id = await stored({}, inBoth);
      const article = await load(id);
      expect(article.toSnapshot()).toMatchObject({ lastNumber: 2, changedIn: 1, translations: [{ language: 'en', draft: null, basedOn: 1, mattersSince: 0, changedIn: 1, published: { number: 2, content: english, publishedAt: clock.now(), publishedBy: ANA } }] });
      expectOk(article.saveTranslation('en', { ...english, title: 'Other' }, ctx()));
      expectOk(await world.articles.save(article));
      expect((await load(id)).toSnapshot()).toMatchObject({ version: 2, changedIn: 1, translations: [{ draft: { ...english, title: 'Other' }, published: { number: 2 }, changedIn: 2 }] });
    });

    it('keeps when one was discarded whole, so nobody brings it back over that', async () => {
      const id = await stored({}, (article) => expectOk(article.saveTranslation('en', english, ctx())));
      const article = await load(id);
      expectOk(article.discardTranslation('en', ctx()));
      expectOk(await world.articles.save(article));
      const without = await load(id);
      expect([without.version, without.changedSince(1, 'en'), without.changedSince(2, 'en')]).toEqual([2, true, false]);
    });

    it('lists where each one is, and offers the published ones without their texts', async () => {
      const id = await stored({}, inBoth);
      const [translated] = await world.articles.listByProduct(PRODUCT);
      expect(translated?.translations).toEqual([{ language: 'en', basedOn: 1, hasDraft: false, published: { number: 2 } }]);
      expect(await world.articles.listPublished(PRODUCT)).toMatchObject([{ id, number: 1, language: 'es', translations: [{ language: 'en', number: 2, mattersSince: 0, title: english.title, summary: english.summary }] }]);
      expect((await world.articles.listPublished(PRODUCT))[0]?.translations[0]).not.toHaveProperty('text');
      expect(await world.articles.publishedContents(PRODUCT, [id])).toEqual([
        { id, number: 1, language: 'es', content: { title: 'Cambiar la clave', summary: 'Los pasos.', text: '# Pasos', captionsId: null } },
        { id, number: 2, language: 'en', content: { title: english.title, summary: english.summary, text: english.text, captionsId: null } },
      ]);
    });

    it('offers none that is only a draft', async () => {
      const id = await stored({}, (article) => {
        expectOk(article.publish(ctx()));
        expectOk(article.saveTranslation('en', english, ctx()));
      });
      expect(await world.articles.listPublished(PRODUCT)).toMatchObject([{ id, translations: [] }]);
      expect(await world.articles.publishedContents(PRODUCT, [id])).toHaveLength(1);
      expect((await world.articles.listByProduct(PRODUCT))[0]?.translations).toEqual([{ language: 'en', basedOn: 0, hasDraft: true, published: null }]);
      expect(await world.articles.publishesFile(PRODUCT, 'image', SHOWN)).toBe(false);
      expect(await world.articles.filesNamed(PRODUCT, 'image', [SHOWN, KEPT])).toEqual([SHOWN]);
    });

    it('shows its files to whoever reads the article, and keeps them from the sweep', async () => {
      await stored({}, inBoth);
      expect(await world.articles.publishesFile(PRODUCT, 'image', SHOWN)).toBe(true);
      expect(await world.articles.publishesFile(PRODUCT, 'video', SHOWN)).toBe(false);
      expect(await world.articles.filesNamed(PRODUCT, 'image', [SHOWN, KEPT])).toEqual([SHOWN]);
    });
  });

  it('keeps every published version, each once, and lists them without their texts, the last one first', async () => {
    const articleId = await stored();
    const version = (number: number, title: string) => ({ articleId, productId: PRODUCT, number, content: content({ title }), publishedAt: clock.now(), publishedBy: number === 1 ? ANA : null });
    await world.versions.add(version(1, 'Una'));
    await world.versions.add(version(2, 'Dos'));
    await expect((async () => world.versions.add(version(2, 'Otra vez')))()).rejects.toThrow();
    const head = { summary: 'Los pasos.', topicIds: [TOPIC], language: 'es', video: null };
    expect(await world.versions.listOf(articleId.toUpperCase())).toEqual([
      { ...version(2, 'Dos'), content: { title: 'Dos', ...head } },
      { ...version(1, 'Una'), content: { title: 'Una', ...head } },
    ]);
    expect((await world.versions.find(articleId, 1)).unwrap()).toEqual(version(1, 'Una'));
    expect((await world.versions.find(articleId, 3)).isNone()).toBe(true);
    expect((await world.versions.find('nada', 1)).isNone()).toBe(true);
    expect(await world.versions.listOf('nada')).toEqual([]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.versions.find(articleId, 1)).isNone()).toBe(true);
      expect(await world.versions.listOf(articleId)).toEqual([]);
    });
  });

  it('says who is editing an article until they leave or their time passes', async () => {
    const [articleId, other] = [await stored(), await stored()];
    const at = (seconds: number): Date => new Date(clock.now().getTime() + seconds * 1000);
    const mark = (agentId: string, seconds: number, article = articleId, language: 'en' | null = null) => world.editing.mark({ articleId: article, productId: PRODUCT, agentId, language, until: at(seconds) });
    const editors = (seconds: number, article = articleId, language: 'en' | null = null) => world.editing.editorsOf(article, language, at(seconds));
    await mark(LUIS, 10);
    await mark(ANA, 10);
    await mark(ANA, 60); // says it again
    await mark(LUIS, 60, other);
    expect(await editors(5, articleId.toUpperCase())).toEqual([ANA, LUIS]);
    expect(await editors(10)).toEqual([ANA]);
    await mark(LUIS, 60, articleId, 'en'); // goes on in another language (ADR-0172 §4)
    expect([await editors(5), await editors(5, articleId, 'en')]).toEqual([[ANA], [LUIS]]);
    await mark(LUIS, 60);
    await world.editing.clear(articleId, ANA);
    await world.editing.clear(articleId, ANA);
    expect(await editors(5)).toEqual([LUIS]);
    expect(await editors(5, 'nada')).toEqual([]);
    await inTenant(OTHER_TENANT_ID, async () => expect(await editors(5)).toEqual([]));
  });
}
