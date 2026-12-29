import { describe, expect, it } from 'vitest';
import type { SuggestableArticle } from '../article.repository.js';
import { MAX_SUGGESTIONS, suggestArticles } from '../article-suggestions.js';
import { articleTermsOf, MAX_LEADING_TERMS, termsOf } from '../article-terms.js';
import type { ArticleTerms } from '../article-terms.js';

const BILLING = 'topic-billing';
const INVOICES = 'topic-invoices';
const CREDIT_NOTES = 'topic-credit-notes';
const ACCESS = 'topic-access';
const topics = [
  { id: BILLING, parentTopicId: null },
  { id: INVOICES, parentTopicId: BILLING },
  { id: CREDIT_NOTES, parentTopicId: INVOICES },
  { id: ACCESS, parentTopicId: null },
];
const NOW = new Date('2026-12-24T12:00:00.000Z');

interface Written extends Partial<Pick<SuggestableArticle, 'topicIds' | 'language' | 'reviewOn' | 'publishedAt'>> {
  readonly title?: string;
  readonly summary?: string;
  readonly text?: string;
  /** What it says in English, being in Spanish. */
  readonly english?: { readonly title?: string; readonly summary?: string; readonly text?: string };
}

/** ADR-0170 §4: which articles a customer is offered before they send a request, and in what order. */
describe('the articles suggested before a ticket', () => {
  const shelf = (written: Readonly<Record<string, Written>>) => {
    const terms = new Map<string, ArticleTerms>();
    const articles = Object.entries(written).map(([id, { title = id, summary = '', text = '', topicIds = [], language = 'es', reviewOn = '2027-06-24', publishedAt = NOW, english }]): SuggestableArticle => {
      terms.set(`${id}/${language}`, articleTermsOf({ title, summary, text }));
      const translation = english === undefined ? undefined : { title: id, summary: '', text: '', ...english };
      if (translation !== undefined) terms.set(`${id}/en`, articleTermsOf(translation));
      const translations = translation === undefined ? [] : [{ language: 'en' as const, number: 2, mattersSince: 0, title: translation.title, summary: translation.summary }];
      return { id, number: 1, mattersSince: 0, title, summary, topicIds, language, video: null, reviewOn, publishedAt, translations };
    });
    return (query: { topicId?: string; text?: string; language?: 'es' | 'en' }) =>
      suggestArticles({ articles, topics, topicId: query.topicId, terms: termsOf(query.text ?? ''), articleTerms: (id, language) => terms.get(`${id}/${language}`), language: query.language, at: NOW }).map((article) => article.id);
  };

  describe('by the topic alone', () => {
    it('offers those of the topic, then those of each topic above it, and never those beside or under it', () => {
      const suggest = shelf({ above: { topicIds: [BILLING] }, own: { topicIds: [INVOICES] }, under: { topicIds: [CREDIT_NOTES] }, beside: { topicIds: [ACCESS] } });
      expect(suggest({ topicId: INVOICES })).toEqual(['own', 'above']);
      expect(suggest({ topicId: CREDIT_NOTES })).toEqual(['under', 'own', 'above']);
      expect(suggest({ topicId: BILLING })).toEqual(['above']);
    });

    it('offers three at most, the last published first', () => {
      const day = (n: number) => new Date(Date.UTC(2026, 10, n));
      const suggest = shelf({ a: { topicIds: [ACCESS], publishedAt: day(1) }, b: { topicIds: [ACCESS], publishedAt: day(4) }, c: { topicIds: [ACCESS], publishedAt: day(3) }, d: { topicIds: [ACCESS], publishedAt: day(2) } });
      expect(MAX_SUGGESTIONS).toBe(3);
      expect(suggest({ topicId: ACCESS })).toEqual(['b', 'c', 'd']);
    });

    it('prefers the language of the form among those of the topic', () => {
      const suggest = shelf({ spanish: { topicIds: [ACCESS] }, english: { topicIds: [ACCESS], language: 'en', publishedAt: new Date(0) } });
      expect(suggest({ topicId: ACCESS, language: 'en' })).toEqual(['english', 'spanish']);
      expect(suggest({ topicId: ACCESS, language: 'es' })).toEqual(['spanish', 'english']);
    });

    it('takes one that has a translation as one in the language of the form (ADR-0172 §7)', () => {
      const suggest = shelf({ later: { topicIds: [ACCESS], publishedAt: new Date(NOW.getTime() + 1) }, both: { topicIds: [ACCESS], english: {} } });
      expect(suggest({ topicId: ACCESS, language: 'en' })).toEqual(['both', 'later']);
      expect(suggest({ topicId: ACCESS, language: 'es' })).toEqual(['later', 'both']);
    });

    it('offers nothing without a topic nor a word, or for a topic nobody knows', () => {
      const suggest = shelf({ own: { topicIds: [ACCESS] } });
      expect(suggest({})).toEqual([]);
      expect(suggest({ topicId: 'topic-gone' })).toEqual([]);
    });

    it('leaves out an article whose review passed, and not on the day itself (ADR-0170 §3)', () => {
      const suggest = shelf({ overdue: { topicIds: [ACCESS], reviewOn: '2026-12-23' }, today: { topicIds: [ACCESS], reviewOn: '2026-12-24' } });
      expect(suggest({ topicId: ACCESS })).toEqual(['today']);
      expect(suggest({ text: 'overdue' })).toEqual([]);
    });
  });

  describe('with what the customer writes', () => {
    it('orders those of the topic by what they say, title over summary over text', () => {
      const suggest = shelf({
        nothing: { topicIds: [ACCESS] },
        inText: { topicIds: [ACCESS], text: 'Cómo bloquear una cuenta' },
        inSummary: { topicIds: [ACCESS], summary: 'Una cuenta que se va a bloquear' },
        inTitle: { topicIds: [ACCESS], title: 'Bloqueo de cuentas' },
      });
      expect(suggest({ topicId: ACCESS, text: 'Me bloquearon la cuenta' })).toEqual(['inTitle', 'inSummary', 'inText']);
    });

    it('keeps those of the topic first, whatever the others say', () => {
      const suggest = shelf({ own: { topicIds: [ACCESS] }, exact: { topicIds: [BILLING], title: 'Descargar facturas' } });
      expect(suggest({ topicId: ACCESS, text: 'descargar facturas' })).toEqual(['own', 'exact']);
    });

    it('works with the text alone, for a product without topics', () => {
      const suggest = shelf({ invoices: { title: 'Descargar una factura' }, password: { title: 'Cambiar la contraseña' } });
      expect(suggest({ text: '¿Cómo cambio mi CONTRASENA?' })).toEqual(['password']);
    });

    it('brings one from another topic with a word in its title or summary, or two in its text; one word in the text is not enough', () => {
      const suggest = shelf({ title: { title: 'Facturas' }, summary: { summary: 'Sobre facturas' }, oneWord: { text: 'Se ve en facturas' }, twoWords: { text: 'Anular facturas' } });
      expect(suggest({ text: 'factura' })).toEqual(['title', 'summary']);
      expect(suggest({ text: 'anular factura' })).toContain('twoWords');
      expect(suggest({ text: 'anular factura' })).not.toContain('oneWord');
    });

    it('does not look past the beginning of a long text', () => {
      const start = Array.from({ length: MAX_LEADING_TERMS }, (_, i) => `palabra${i}`).join(' ');
      const suggest = shelf({ late: { text: `${start} anular facturas` }, soon: { text: `anular facturas ${start}` } });
      expect(suggest({ text: 'anular factura' })).toEqual(['soon']);
    });

    it('gives more weight to the words that few articles have', () => {
      const suggest = shelf({ a: { title: 'Sistema de obras' }, b: { title: 'Sistema de bodega' }, c: { title: 'Sistema de contratos' }, d: { title: 'Retenciones' } });
      expect(suggest({ text: 'el sistema no muestra las retenciones' })[0]).toBe('d');
    });

    it('looks in every language, offers each article once, and goes by the one that says the most (ADR-0172 §7)', () => {
      const suggest = shelf({ both: { title: 'Anular una factura', english: { title: 'Void an invoice', summary: 'Invoices and their voids' } }, text: { text: 'invoice void' }, other: { title: 'Bodega' } });
      expect(suggest({ text: 'void invoice', language: 'es' })).toEqual(['both', 'text']);
      expect(suggest({ text: 'anular factura', language: 'en' })).toEqual(['both']);
    });

    it('is not moved by greetings and other words every request has', () => {
      const suggest = shelf({ help: { title: 'Hola, buenos días: ayuda para los que necesitan un favor' } });
      expect(suggest({ text: 'Hola, buenos días. Necesito ayuda, por favor, muchas gracias.' })).toEqual([]);
    });
  });
});
