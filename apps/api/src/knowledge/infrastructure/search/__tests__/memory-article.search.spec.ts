import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryArticleRepository } from '../../../../../test/fakes/in-memory-article.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ArticleTermIndex } from '../../../application/article-term-index.js';
import { Article } from '../../../domain/article.js';
import { MemoryArticleSearch } from '../memory-article.search.js';

const [HELP, BILLING, FOREIGN, EDITH] = ['aa', 'ab', 'ac', 'e0'].map((suffix) => `00000000-0000-7000-8000-0000000000${suffix}`) as [string, string, string, string];

/** ADR-0170 §8, §11: the academy's search over the words the process keeps. How it ranks is `domain/article-search`. */
describe('MemoryArticleSearch', () => {
  let articles: InMemoryArticleRepository;
  let search: MemoryArticleSearch;
  const [ids, clock] = [new FakeIdGenerator(), new FakeClock(new Date('2026-12-24T12:00:00.000Z'))];
  const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], teamIds: [] } });

  const published = async (title: string, text = 'Los pasos.', productId = HELP): Promise<string> => {
    const article = expectOk(Article.create({ productId, content: { title, summary: `Sobre ${title}`, text, topicIds: [], language: 'es' } }, ctx()));
    expectOk(article.publish(ctx()));
    expectOk(await articles.save(article));
    return article.id;
  };
  const find = async (text: string, productIds: readonly string[] = [HELP]) => (await search.find({ productIds, text, language: 'es', at: clock.now() })).map(({ title }) => title);

  beforeEach(() => {
    articles = new InMemoryArticleRepository();
    search = new MemoryArticleSearch(articles, new ArticleTermIndex(articles));
  });

  it('finds what a product publishes, by what its text says', async () => {
    await published('Invitar a alguien', 'Le llega un correo de verificación.');
    await published('Cambiar la clave');
    await published('Verificación', undefined, BILLING);
    expect(await find('verificacion')).toEqual(['Invitar a alguien']);
  });

  it('finds what each of several products publishes, and nothing of any other', async () => {
    await published('Verificación', undefined, BILLING);
    await published('Verificar el correo', 'Verificación');
    await published('Verificación ajena', undefined, FOREIGN);
    expect(await find('verificación', [HELP, BILLING])).toEqual(['Verificación', 'Verificar el correo']);
  });

  it('stops finding what is archived, and reads each text once', async () => {
    const id = await published('Clave vieja');
    await published('Clave nueva');
    expect(await find('clave')).toHaveLength(2);
    const gone = (await articles.findById(id)).unwrap();
    expectOk(gone.archive(ctx()));
    expectOk(await articles.save(gone));
    expect(await find('clave')).toEqual(['Clave nueva']);
    expect(articles.textsRead).toHaveLength(2);
  });

  it('reads nothing with nothing to look for', async () => {
    await published('Clave');
    expect(await find(' ¿? ')).toEqual([]);
    expect(await search.quote({ productIds: [HELP], text: ' ¿? ', at: clock.now() })).toEqual([]);
    expect(articles.textsRead).toEqual([]);
  });

  describe('in several languages (ADR-0172 §7)', () => {
    const translate = async (articleId: string, title: string, text: string): Promise<void> => {
      const article = (await articles.findById(articleId)).unwrap();
      expectOk(article.saveTranslation('en', { title, summary: `About ${title}`, text }, ctx()));
      expectOk(article.publishTranslation('en', { original: 1, changeMatters: false }, ctx()));
      expectOk(await articles.save(article));
    };
    const quoteIn = async (language: 'es' | 'en' | undefined, text: string) =>
      (await search.quote({ productIds: [HELP], text, language, at: clock.now() })).map(({ article, excerpt }) => [article.title, article.language, excerpt.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('')]);

    it('finds it by any, and tells of it and quotes it in the one the customer reads', async () => {
      await translate(await published('Entrar', 'Revisa el **correo** con el que te invitaron.'), 'Sign in', 'Look at the **mailbox** you were invited with.');
      expect(await quoteIn('en', 'mailbox')).toEqual([['Sign in', 'en', 'Look at the [mailbox] you were invited with.']]);
      expect(await quoteIn('en', 'correo')).toEqual([['Sign in', 'en', 'About Sign in']]); // it does not say it in English
      for (const language of ['es', undefined] as const) {
        expect(await quoteIn(language, 'correo')).toEqual([['Entrar', 'es', 'Revisa el [correo] con el que te invitaron.']]);
        expect(await quoteIn(language, 'mailbox')).toEqual([['Entrar', 'es', 'Sobre Entrar']]);
      }
    });
  });

  describe('quoting what it finds', () => {
    const quote = async (text: string, productIds: readonly string[] = [HELP]) =>
      (await search.quote({ productIds, text, language: 'es', at: clock.now() })).map(({ article, excerpt }) => [article.title, excerpt.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('')]);

    it('gives the same articles, each with its summary or with what its text says', async () => {
      await published('Cambiar el correo');
      await published('Entrar', '1. Revisa el **correo** con el que te invitaron.');
      await published('Correo de facturas', 'Se cambia en tu perfil.', BILLING);
      expect(await quote('correo', [HELP, BILLING])).toEqual([
        ['Cambiar el correo', 'Sobre Cambiar el [correo]'],
        ['Correo de facturas', 'Sobre [Correo] de facturas'],
        ['Entrar', 'Revisa el [correo] con el que te invitaron.'],
      ]);
      expect((await search.quote({ productIds: [HELP], text: 'correo', at: clock.now() })).map(({ article }) => article)).toEqual(await search.find({ productIds: [HELP], text: 'correo', at: clock.now() }));
    });

    it('reads again only the texts that it quotes, by their id', async () => {
      await published('Cambiar el correo', 'El correo se cambia en tu perfil.');
      const said = await published('Entrar', 'Revisa el correo.');
      await find('correo');
      articles.textsRead.length = 0;
      await find('correo');
      expect(articles.textsRead).toEqual([]);
      await quote('correo');
      expect(articles.textsRead).toEqual([said]);
    });
  });
});
