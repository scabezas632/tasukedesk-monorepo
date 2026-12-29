import { describe, expect, it } from 'vitest';
import { articlesForReply } from '../article-links.js';
import type { SuggestableArticle } from '../article.repository.js';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const topics = [
  { id: 'access', parentTopicId: null },
  { id: 'passwords', parentTopicId: 'access' },
  { id: 'two-steps', parentTopicId: 'passwords' },
  { id: 'billing', parentTopicId: null },
];
const article = (id: string, topicIds: readonly string[], overrides: Partial<SuggestableArticle> = {}): SuggestableArticle => ({ id, number: 1, mattersSince: 0, title: id, summary: '', topicIds, language: 'es', video: null, reviewOn: '2027-06-24', publishedAt: NOW, translations: [], ...overrides });

/** ADR-0170 §4: what an agent is offered to put in a reply before looking for anything. */
describe('the articles for a reply', () => {
  const offered = (articles: readonly SuggestableArticle[], topicId?: string) => articlesForReply({ articles, topics, topicId, at: NOW }).map(({ article: { id }, matchesTopic }) => (matchesTopic ? `${id}*` : id));

  it('are those of the topic of the ticket first, the nearest one first, and then the others, by title', () => {
    const shelf = [article('Zeta', ['billing']), article('Árbol', []), article('Guía 10', ['access']), article('Guía 2', ['access']), article('Clave', ['passwords']), article('Activarla', ['two-steps']), article('Beta', ['billing'])];
    expect(offered(shelf, 'passwords')).toEqual(['Clave*', 'Guía 2*', 'Guía 10*', 'Activarla', 'Árbol', 'Beta', 'Zeta']);
    expect(offered(shelf)).toEqual(['Activarla', 'Árbol', 'Beta', 'Clave', 'Guía 2', 'Guía 10', 'Zeta']);
    expect(offered(shelf, 'unknown')).toEqual(offered(shelf));
  });

  it('are by the nearest of their topics', () => {
    expect(offered([article('Uno', ['access']), article('Dos', ['billing', 'access', 'passwords'])], 'passwords')).toEqual(['Dos*', 'Uno*']);
  });

  it('leave for the end those whose review passed (§3)', () => {
    const overdue = { reviewOn: '2026-12-24' };
    expect(offered([article('Acceso viejo', ['access'], overdue), article('Boleta vieja', ['billing'], overdue), article('Clave', ['access']), article('Factura', ['billing'])], 'access')).toEqual(['Clave*', 'Factura', 'Acceso viejo*', 'Boleta vieja']);
  });

  it('are twenty at most', () => {
    expect(offered(Array.from({ length: 30 }, (_, i) => article(`Guía ${i}`, [])))).toHaveLength(20);
  });
});
