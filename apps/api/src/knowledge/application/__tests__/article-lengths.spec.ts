import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../../domain/article.repository.js';
import type { ArticleLanguage } from '../../domain/article.js';
import { readIn } from '../../domain/reading-language.js';
import { ArticleLengths } from '../article-lengths.js';

const [HELP, BILLING] = ['00000000-0000-7000-8000-0000000000aa', '00000000-0000-7000-8000-0000000000ab'];
const VIDEO = '00000000-0000-7000-8000-0000000000f1';
const words = (count: number): string => Array.from({ length: count }, () => 'palabra').join(' ');

/** ADR-0178 §1: the lengths are worked out from what is published and kept in the memory of the API. */
describe('how long the articles take', () => {
  const world = () => {
    const reads: string[] = [];
    const texts = [
      { productId: HELP, id: 'a', number: 1, language: 'es' as const, text: words(600) },
      { productId: HELP, id: 'a', number: 2, language: 'en' as const, text: words(1000) },
      { productId: HELP, id: 'b', number: 1, language: 'es' as const, text: `${words(200)}\n\n![Un video](video:${VIDEO})` },
      { productId: BILLING, id: 'c', number: 1, language: 'es' as const, text: words(400) },
    ];
    const publishedContents = (productId: string, ids: readonly string[]) => {
      reads.push(`${productId === HELP ? 'help' : 'billing'}: ${ids.join()}`);
      return Promise.resolve(texts.filter((one) => one.productId === productId && ids.includes(one.id)).map(({ id, number, language, text }) => ({ id, number, language, content: { title: '', summary: '', text } })));
    };
    const ready = (productId: string, ids: readonly string[]) => Promise.resolve(productId === HELP ? ids.map((id) => ({ id, duration: 180 }) as never) : []);
    const article = (id: string, others: readonly { language: ArticleLanguage; number: number }[] = []) =>
      ({ id, number: 1, language: 'es', title: '', summary: '', topicIds: [], translations: others.map((other) => ({ ...other, title: '', summary: '', mattersSince: 0 })) }) as unknown as SuggestableArticle;
    return { reads, article, lengths: new ArticleLengths({ publishedContents }, { ready }) };
  };

  it('tells each in the language it is read in', async () => {
    const { article, lengths } = world();
    const original = article('a', [{ language: 'en', number: 2 }]);
    expect([(await lengths.minutesOf([HELP], [original]))({ id: 'a' }), (await lengths.minutesOf([HELP], [readIn(original, 'en')]))({ id: 'a' })]).toEqual([3, 5]);
  });

  it('adds the videos of a text, and finds the articles of several products', async () => {
    const { article, lengths } = world();
    const minutes = await lengths.minutesOf([HELP, BILLING], [article('b'), article('c')]);
    expect([minutes({ id: 'b' }), minutes({ id: 'c' })]).toEqual([4, 2]);
  });

  it('reads a text only once, and only of what it is asked for', async () => {
    const { article, lengths, reads } = world();
    await lengths.minutesOf([HELP, BILLING], [article('b'), article('c')]);
    await lengths.minutesOf([HELP, BILLING], [article('c'), article('b')]);
    expect(reads).toEqual(['help: b,c', 'billing: c']);
  });

  it('says a minute of one that was published again in between, which the next time is right', async () => {
    const { lengths, article } = world();
    expect((await lengths.minutesOf([HELP], [{ ...article('a'), number: 7 }]))({ id: 'a' })).toBe(1);
  });
});
