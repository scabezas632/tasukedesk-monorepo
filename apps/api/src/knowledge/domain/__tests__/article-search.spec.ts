import { describe, expect, it } from 'vitest';
import { MAX_FOUND_ARTICLES, searchArticles } from '../article-search.js';
import { articleTermsOf, MAX_LEADING_TERMS, spokenTermsOf } from '../article-terms.js';
import type { SuggestableArticle } from '../article.repository.js';

const NOW = new Date('2026-12-24T12:00:00.000Z');

interface Written extends Partial<Pick<SuggestableArticle, 'title' | 'summary' | 'language' | 'reviewOn'>> {
  readonly text?: string;
  /** What its video says. */
  readonly spoken?: string;
  /** What it says in English, being in Spanish. */
  readonly english?: { readonly title: string; readonly summary?: string; readonly text?: string };
}

/** ADR-0170 §3, §8, §11: what a customer finds in the academy with some words, and in what order. */
describe('the search of the academy', () => {
  const shelf = (written: Readonly<Record<string, Written>>) => {
    const articles = Object.entries(written).map(([id, { title = id, summary = '', language = 'es', reviewOn = '2027-06-24', english }]): SuggestableArticle => ({
      id, number: 1, mattersSince: 0, title, summary, topicIds: [], language, video: null, reviewOn, publishedAt: NOW,
      translations: english === undefined ? [] : [{ language: 'en', number: 2, mattersSince: 0, title: english.title, summary: english.summary ?? '' }],
    }));
    const terms = new Map(
      articles.flatMap(({ id, title, summary, language, translations }) => [
        [`${id}/${language}`, articleTermsOf({ title, summary, text: written[id]?.text ?? '' })] as const,
        ...translations.map((one) => [`${id}/${one.language}`, articleTermsOf({ ...one, text: written[id]?.english?.text ?? '' })] as const),
      ]),
    );
    const spokenTerms = (id: string, of: string) => {
      const spoken = of === (written[id]?.language ?? 'es') ? written[id]?.spoken : undefined;
      return spoken === undefined ? undefined : spokenTermsOf([{ text: spoken }]);
    };
    return (text: string, language?: 'es' | 'en') => searchArticles({ articles, text, articleTerms: (id, of) => terms.get(`${id}/${of}`), spokenTerms, language, at: NOW }).map(({ article }) => article.id);
  };

  it('finds what says it in the title, the summary or anywhere in the text, in that order', () => {
    const start = Array.from({ length: MAX_LEADING_TERMS }, (_, i) => `palabra${i}`).join(' ');
    const find = shelf({ late: { text: `${start} y el certificado` }, text: { text: 'Pide un certificado' }, summary: { summary: 'Los certificados' }, title: { title: 'Certificado' }, other: { title: 'Otra cosa', text: 'Nada' } });
    expect(find('certificados')).toEqual(['title', 'summary', 'text', 'late']);
  });

  it('finds what only its video says, after what is written, and its half-written words too', () => {
    const find = shelf({ spoken: { title: 'Subir un archivo', spoken: 'Elige un plano o un presupuesto' }, text: { text: 'El presupuesto se aprueba' }, other: { title: 'Bodega' } });
    expect(find('presupuesto')).toEqual(['text', 'spoken']);
    expect(find('presup')).toEqual(['text', 'spoken']);
    expect(find('archivo presupuesto')[0]).toBe('spoken'); // half of it is in its title, and the other half in its video
  });

  it('puts first what says more of the words, and leaves out what says less than half of them', () => {
    const find = shelf({ one: { title: 'Orden' }, two: { text: 'Aprobar una orden' }, three: { text: 'Aprobar una orden de compra' }, none: { title: 'Bodega' } });
    expect(find('aprobar orden compra')).toEqual(['three', 'two']);
    expect(find('orden compra')).toEqual(['three', 'one', 'two']); // half of them, in the title or in the text
  });

  it('gives more weight to the words that few articles have', () => {
    const find = shelf({ a: { title: 'Sistema de obras' }, b: { title: 'Sistema de bodega' }, c: { title: 'Sistema de contratos' }, d: { title: 'Retenciones' } });
    expect(find('sistema retenciones')[0]).toBe('d');
  });

  it('puts down an article whose review passed, and still finds it (§3)', () => {
    const find = shelf({ overdue: { title: 'Anular una factura', reviewOn: '2026-12-23' }, current: { title: 'Anular una factura vencida', reviewOn: '2026-12-24' }, said: { text: 'anular facturas' } });
    expect(find('anular factura')).toEqual(['current', 'overdue', 'said']);
  });

  it('finds with the last word half written, and only then', () => {
    const find = shelf({ invoices: { title: 'Facturación electrónica' }, faults: { title: 'Fallas de la impresora' } });
    for (const written of ['fac', 'factu', 'facturac', 'facturación elec', 'electrónica fac']) expect(find(written)).toEqual(['invoices']);
    expect(find('fac electrónica')).toEqual(['invoices']); // by the second word
    expect(find('fac zzz')).toEqual([]);
    expect(find('fa')).toEqual([]);
  });

  it('takes a last word that is there as it is written, and not for the beginning of others', () => {
    const find = shelf({ cost: { title: 'Centro de costo' }, coast: { title: 'Costumbres' } });
    expect(find('costo')).toEqual(['cost']);
  });

  it('does not lose what it found while a common word is being written', () => {
    const find = shelf({ state: { title: 'Estado de pago' }, other: { title: 'Bodega' } });
    expect(find('esta')).toEqual(['state']);
    expect(find('pago de esta')).toEqual(['state']);
    expect(find('bodega que')).toEqual(['other']);
  });

  it('finds a title by its words as they are written, the common ones and the short numbers too', () => {
    const find = shelf({ order: { title: 'Cómo hacer un pedido' }, help: { title: 'Pedir ayuda' }, invoice: { title: 'Factura 33' }, credit: { title: 'Factura electrónica 61' }, other: { title: 'Otra cosa', text: 'Cómo hacer la 61' } });
    for (const written of ['cómo', 'como hac', 'Como hacer']) expect(find(written)).toEqual(['order']);
    expect(find('ayuda')).toEqual(['help']);
    expect(find('33')).toEqual(['invoice']);
    expect(find('factura 61')).toEqual(['credit', 'invoice']);
    for (const nothing of ['hacer como nadie', '3', 'co']) expect(find(nothing)).toEqual([]);
  });

  describe('in several languages (ADR-0172 §7)', () => {
    it('finds each article once, in any language it is in, whichever the customer reads', () => {
      const find = shelf({ both: { title: 'Anular una factura', english: { title: 'Void an invoice' } }, other: { title: 'Bodega' } });
      for (const language of ['es', 'en'] as const) for (const text of ['anular factura', 'void invoice', 'voi', 'an invoice']) expect(find(text, language)).toEqual(['both']);
    });

    it('goes by the language that says the most, and asks for what is looked for in one of them alone', () => {
      const find = shelf({ inText: { text: 'plano' }, both: { text: 'plano', english: { title: 'Plano' } }, halves: { title: 'Bodega', english: { title: 'Warehouse' } } });
      expect(find('plano')).toEqual(['both', 'inText']);
      expect(find('bodega warehouse zzz')).toEqual([]);
    });

    it('settles a tie with the language the customer reads', () => {
      const find = shelf({ a: { title: 'Error 4040' }, b: { title: 'Error 4040', english: { title: 'Error 4040' } } });
      expect(find('4040', 'en')).toEqual(['b', 'a']);
      expect(find('4040', 'es')).toEqual(['a', 'b']);
    });

    it('does not make a word less rare because its article says it in both', () => {
      const find = shelf({ ab: { text: 'Alfa', english: { title: 'x', text: 'Alfa' } }, one: { text: 'Beta' }, other: { text: 'Gama' } });
      expect(find('beta alfa', 'es')).toEqual(['ab', 'one']); // as rare as each other: the shortest title goes first
    });
  });

  it('puts down an article whose review passed when only its title says it, too (§3)', () => {
    const find = shelf({ overdue: { title: 'Cómo hacer', reviewOn: '2026-12-23' }, current: { title: 'Cómo hacer un pedido' } });
    expect(find('como hacer')).toEqual(['current', 'overdue']);
  });

  it('prefers the language of the page, and then the title that says little else', () => {
    const find = shelf({ long: { title: 'Login con la cuenta de otra empresa' }, short: { title: 'Login' }, english: { title: 'Login', language: 'en' } });
    expect(find('login', 'es')).toEqual(['short', 'long', 'english']);
    expect(find('login', 'en')).toEqual(['english', 'short', 'long']);
  });

  it('finds twenty at most, and nothing with nothing to look for', () => {
    const find = shelf(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Nota ${i}`, {}])));
    expect(MAX_FOUND_ARTICLES).toBe(20);
    expect(find('nota')).toHaveLength(20);
    for (const nothing of ['', '  ¿? ', 'que']) expect(find(nothing)).toEqual([]);
  });
});
