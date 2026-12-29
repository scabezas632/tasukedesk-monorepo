import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { articlesOn, shelvesOf } from '../topic-shelves.js';
import type { BrowsedTopic } from '../topic-shelves.js';

const topic = (id: string, parentTopicId: string | null = null, archived = false): BrowsedTopic => ({ id, name: id, parentTopicId, archived });
const article = (title: string, ...topicIds: string[]): SuggestableArticle => ({ id: title, title, summary: '', number: 1, mattersSince: 0, topicIds, language: 'es', video: null, reviewOn: '2027-06-24', publishedAt: new Date(0), translations: [] });
const told = (shelves: ReturnType<ReturnType<typeof shelvesOf>['under']>) => shelves.map(({ name, depth, articles }) => [name, depth, articles.map(({ title }) => title)]);

/** ADR-0170 §8: how a customer goes through the published articles, by the topics of the product. */
describe('the articles by topic', () => {
  it('are under each topic they name, by title, and the topics by name', () => {
    const shelves = shelvesOf([topic('Obras'), topic('Ámbar'), topic('Notas', 'Obras'), topic('Facturas', 'Obras')], [article('Paso 10', 'Facturas'), article('Paso 2', 'Facturas', 'Notas'), article('Ábaco', 'Obras')]);
    expect(shelves.roots.map(({ name }) => name)).toEqual(['Ámbar', 'Obras']);
    expect(told(shelves.under('Obras'))).toEqual([
      ['Obras', 1, ['Ábaco']],
      ['Facturas', 2, ['Paso 2', 'Paso 10']],
      ['Notas', 2, ['Paso 2']],
    ]);
  });

  it('say a topic above another only when there is something to read in it or under it', () => {
    const shelves = shelvesOf([topic('Obras'), topic('Facturas', 'Obras'), topic('Electrónicas', 'Facturas'), topic('Notas', 'Obras')], [article('Anular', 'Electrónicas')]);
    expect(told(shelves.under('Obras'))).toEqual([
      ['Obras', 1, []],
      ['Facturas', 2, []],
      ['Electrónicas', 3, ['Anular']],
    ]);
    expect(shelvesOf([topic('Obras')], []).under('Obras')).toEqual([]);
  });

  it('are said once for a topic and one inside it: under the one inside', () => {
    const shelves = shelvesOf([topic('Obras'), topic('Facturas', 'Obras')], [article('Anular', 'Obras', 'Facturas')]);
    expect(told(shelves.under('Obras'))).toEqual([
      ['Obras', 1, []],
      ['Facturas', 2, ['Anular']],
    ]);
  });

  it('go up to the nearest topic that is not archived, and are on no shelf without one', () => {
    const shelves = shelvesOf([topic('Obras'), topic('Viejas', 'Obras', true), topic('Cerrado', null, true)], [article('Sigue', 'Viejas'), article('Suelto', 'Cerrado'), article('Sin tema'), article('De un tema borrado', 'nadie')]);
    expect(told(shelves.under('Obras'))).toEqual([['Obras', 1, ['Sigue']]]);
    expect(shelves.roots.map(({ name }) => name)).toEqual(['Obras']);
    expect(shelves.under('Cerrado')).toEqual([]);
    expect(shelves.loose.map(({ title }) => title)).toEqual(['De un tema borrado', 'Sin tema', 'Suelto']);
  });

  it('are counted once however many shelves they are on', () => {
    const shelves = shelvesOf([topic('Obras'), topic('Facturas', 'Obras'), topic('Notas', 'Obras')], [article('Zeta', 'Notas'), article('Anular', 'Facturas', 'Notas')]);
    expect(articlesOn(shelves.under('Obras')).map(({ title }) => title)).toEqual(['Anular', 'Zeta']);
  });
});
