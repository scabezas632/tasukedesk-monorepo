import { describe, expect, it } from 'vitest';
import { excerptOf, MAX_EXCERPT, momentOf } from '../article-excerpt.js';
import { searchArticles } from '../article-search.js';
import { articleTermsOf, spokenTermsOf } from '../article-terms.js';
import type { SuggestableArticle } from '../article.repository.js';

const NOW = new Date('2026-12-24T12:00:00.000Z');

/** ADR-0170 §8: what a customer reads under the title of an article that a search found. */
describe('the excerpt of an article', () => {
  /** What is quoted of an article for some words, with the ones that were looked for between brackets. */
  const quoted = (text: string, written: { readonly title?: string; readonly summary?: string; readonly text?: string }, lost = false): string => {
    const [title, summary, body] = [written.title ?? 'Título', written.summary ?? 'Resumen', written.text ?? ''];
    const article: SuggestableArticle = { id: 'a', number: 1, mattersSince: 0, title, summary, topicIds: [], language: 'es', video: null, reviewOn: '2027-06-24', publishedAt: NOW, translations: [] };
    const [found] = searchArticles({ articles: [article], text, articleTerms: () => articleTermsOf({ title, summary, text: body }), at: NOW });
    if (found === undefined) throw new Error('Not found');
    const pieces = excerptOf({ summary, text: lost ? undefined : body, words: found.words });
    expect(pieces.filter((piece, at) => piece.text === '' || piece.found === pieces[at - 1]?.found)).toEqual([]); // each piece as long as it can be
    return pieces.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('');
  };

  it('is its summary, with the words that are looked for told apart', () => {
    expect(quoted('correo', { summary: 'Cambia el correo con el que ingresas.', text: 'El correo se cambia en tu perfil.' })).toBe('Cambia el [correo] con el que ingresas.');
    expect(quoted('clave', { title: 'Cambiar la clave', summary: 'Los pasos para cambiarla.', text: 'La clave.' })).toBe('Los pasos para cambiarla.');
  });

  it('tells a word apart as the search finds it: with another ending, capitals or accents, and half written', () => {
    const summary = 'Las Facturas y la Facturación electrónica';
    expect(quoted('factura', { summary })).toBe('Las [Facturas] y la [Facturación] electrónica');
    expect(quoted('ELECTRONICA', { summary })).toBe('Las Facturas y la Facturación [electrónica]');
    expect(quoted('electro', { summary })).toBe('Las Facturas y la Facturación [electrónica]');
    expect(quoted('facturación', { summary: summary.normalize('NFD') }).normalize('NFC')).toBe('Las [Facturas] y la [Facturación] electrónica');
  });

  it('leaves alone the words that say nothing', () => {
    expect(quoted('cómo cambiar el correo', { summary: 'Cómo cambiar el correo' })).toBe('Cómo [cambiar] el [correo]');
  });

  it('is the line of its text that says what neither its title nor its summary does', () => {
    const text = '# Antes de empezar\n\nPide ayuda si hace falta.\n\n1. Entra a la aplicación.\n2. Revisa el **correo** con el que [te invitaron](https://example.test/correo).\n\nEl correo llega en minutos.';
    expect(quoted('correo', { title: 'Usuario no encontrado', summary: 'Qué hacer al ingresar.', text })).toBe('Revisa el [correo] con el que te invitaron.');
  });

  it('keeps the cells of a row of a table apart', () => {
    const text = '| Rol | Qué puede hacer |\n| --- | --- |\n| Supervisor | Cambiar el **correo** |\n| Lector | Ver las obras |';
    expect(quoted('correo', { text })).toBe('Supervisor · Cambiar el [correo]');
  });

  it('is the line that says the most of what only the text says, with the other words told apart too', () => {
    const text = 'Cambiar es fácil.\n\n> Cambiar la clave pide tu correo.\n\n- Llega un correo de verificación al cambiar.';
    expect(quoted('cambiar correo', { title: 'Cambiar la clave', text })).toBe('[Cambiar] la clave pide tu [correo].');
    expect(quoted('cambiar verificación correo', { title: 'Cambiar la clave', text })).toBe('Llega un [correo] de [verificación] al [cambiar].');
  });

  it('is never longer than it takes to know why the article is there, and is cut between words', () => {
    const [before, after] = ['Antes de todo esto hay muchas palabras que no dicen nada de lo que se busca aquí. ', ' y después vienen muchas otras que tampoco lo dicen, una detrás de la otra'.repeat(4)];
    const long = quoted('retenciones', { text: `${before}Las retenciones van aparte${after}.` });
    expect(long).toMatch(/^…dicen nada de lo que se busca aquí\. Las \[retenciones\] van aparte y después .+ \p{L}+…$/u);
    expect(long.replace(/[[\]…]/g, '').length).toBeLessThanOrEqual(MAX_EXCERPT);
    expect(quoted('retenciones', { text: `Las retenciones van aparte${after}.` })).toMatch(/^Las \[retenciones\] van aparte/);
    const summary = quoted('retenciones', { title: 'Retenciones', summary: `${before}${after}.` });
    expect([summary.startsWith(before), summary.endsWith('…'), summary.length <= MAX_EXCERPT + 1]).toEqual([true, true, true]);
    expect(quoted('retenciones', { summary: `${before}${before}Las retenciones van aparte.` })).toMatch(/^….+Las \[retenciones\] van aparte\.$/);
  });

  it('cuts a word that is longer than that on its own', () => {
    expect(quoted('clave', { text: `clave ${'🔑'.repeat(MAX_EXCERPT)}` })).toMatch(/^\[clave\] (?:🔑){77}…$/u);
    expect(quoted('clave', { title: 'Clave', summary: 'x'.repeat(MAX_EXCERPT * 2) })).toBe(`${'x'.repeat(MAX_EXCERPT)}…`);
  });

  it('is its summary when its text is no longer there, or cannot be read', () => {
    expect(quoted('correo', { text: 'Revisa el correo.' }, true)).toBe('Resumen');
    expect(quoted('correo', { text: 'Revisa el correo [aquí](javascript:nada).' })).toBe('Resumen');
  });

  it('is nothing of an article without a summary', () => {
    expect(quoted('clave', { title: 'Clave', summary: '' })).toBe('');
  });
});

/** ADR-0187: the minute of its video in which an article says what is looked for. */
describe('the moment of a video', () => {
  const CUES = [
    { start: 0, end: 3900, text: 'Abre la obra y entra en Documentos.' },
    { start: 4250, end: 9000, text: 'Elige Subir y busca el archivo:\nun plano o un presupuesto.' },
    { start: 9000, end: 12_000, text: 'El presupuesto queda guardado.' },
  ];
  const moment = (text: string, written: { readonly title?: string; readonly summary?: string; readonly text?: string } = {}) => {
    const [title, summary, body] = [written.title ?? 'Título', written.summary ?? 'Resumen', written.text ?? ''];
    const article: SuggestableArticle = { id: 'a', number: 1, mattersSince: 0, title, summary, topicIds: [], language: 'es', video: null, reviewOn: '2027-06-24', publishedAt: NOW, translations: [] };
    const [found] = searchArticles({ articles: [article], text, articleTerms: () => articleTermsOf({ title, summary, text: body }), spokenTerms: () => spokenTermsOf(CUES), at: NOW });
    const said = momentOf(CUES, found?.words ?? []);
    return said === null ? null : [said.seconds, said.excerpt.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('')];
  };

  it('is the first line that says the most of it, in whole seconds, with its words told apart', () => {
    expect(moment('presupuesto')).toEqual([4, 'Elige Subir y busca el archivo: un plano o un [presupuesto].']);
    expect(moment('presupuesto guardado')).toEqual([9, 'El [presupuesto] queda [guardado].']);
  });

  it('is also that of a word its text says, which the video may answer sooner', () => {
    expect(moment('presupuesto', { text: 'El presupuesto se aprueba.' })?.[0]).toBe(4);
  });

  it('is none when its title or its summary already says it, or the video says nothing of it', () => {
    expect([moment('presupuesto', { title: 'Presupuestos' }), moment('presupuesto', { summary: 'El presupuesto' }), moment('bodega', { text: 'La bodega' })]).toEqual([null, null, null]);
  });
});
