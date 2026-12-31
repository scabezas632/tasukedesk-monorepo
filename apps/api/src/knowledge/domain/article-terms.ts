import type { ArticleContent, ArticleLanguage } from './article.js';

/** Bounds ADR-0170 does not fix: how many different words of an article are kept, and how many of what a customer writes are compared with them. */
export const MAX_ARTICLE_TERMS = 2000;
export const MAX_REQUEST_TERMS = 60;
/** Of an article, those that tell what it is about: its title, its summary and the beginning of its text. */
export const MAX_LEADING_TERMS = 300;

/** What a word counts for by where the article says it: `LATE`, after the leading ones. */
export const TermWeight = { TITLE: 4, SUMMARY: 2, TEXT: 1, LATE: 0.5 } as const;

/** The words of an article, each with the most it counts for. */
export type ArticleTerms = ReadonlyMap<string, number>;

/** Those of an article in one of the languages it is published in. */
export type TermsOfArticle = (articleId: string, language: ArticleLanguage) => ArticleTerms | undefined;

/** The endings of Spanish and English that say the number, the gender or the tense, and not what is meant. The longest that leaves four letters is taken off. */
const ENDINGS = [
  'aciones', 'iciones', 'amiento', 'imiento', 'amente', 'acion', 'icion', 'mente', 'ieron', 'iendo', 'ando', 'aron', 'adas', 'ados', 'idas', 'idos', 'enes',
  'ada', 'ado', 'ida', 'ido', 'ing', 'ar', 'er', 'ir', 'as', 'es', 'os', 'an', 'en', 'ed', 'a', 'e', 'o', 's',
];
const MIN_WORD = 3;
const MIN_STEM = 4;
/** A shorter word that says something: the initials a trade writes with («OC», «NC»). */
const INITIALS = /^\p{L}{2}$/u;

const stemOf = (word: string): string => {
  const ending = ENDINGS.find((candidate) => word.length - candidate.length >= MIN_STEM && word.endsWith(candidate));
  return ending === undefined ? word : word.slice(0, -ending.length);
};

/** The words every request has, whatever it is about. */
const COMMON = new Set(
  (
    'de la el en un al se lo le me te mi tu su si no ni ya yo es he ha va vi da di os ir ud sr ok to of in is it on at by or an as be do go if my so up us we am hi ' +
    'que para por con sin los las una uno unos del como esta este esto estos estas ese esa eso pero sus son hay mas muy ser fue era han nos les cuando donde porque desde hasta sobre entre tambien solo ' +
    'todo todos toda cada otra otro algo nada bien mal aqui ahi alli hoy ayer tengo tiene tienen puedo puede pueden quiero necesito debo debe hacer hace haciendo estoy estan estaba favor hola buenas ' +
    'buenos dias tardes noches gracias muchas saludos estimados estimado estimada ayuda ayudar ' +
    'the and for with that this these those from you your are not can cannot how what when where why which have has had was were but please hello thanks thank need want help does did get our out any all'
  )
    .split(' ')
    .map(stemOf),
);

/** The words of a text as they are compared letter by letter: without case nor accents. */
const plainWordsOf = (text: string): RegExpStringIterator<RegExpExecArray> => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().matchAll(/[\p{L}\p{N}]+/gu);

/** The words of a text that say something, without their endings: how «Facturación» and «facturas» are the same one. */
function* wordsOf(text: string): Generator<string> {
  for (const [word] of plainWordsOf(text)) {
    if (word.length < MIN_WORD && !INITIALS.test(word)) continue;
    const stem = stemOf(word);
    if (!COMMON.has(stem)) yield stem;
  }
}

/** The words of what a customer writes, each once, in order. */
export function termsOf(text: string): readonly string[] {
  const terms = new Set<string>();
  for (const word of wordsOf(text)) {
    terms.add(word);
    if (terms.size === MAX_REQUEST_TERMS) break;
  }
  return [...terms];
}

/** The last word of a text, whatever it says: the one that may still be being written. */
export const lastWordOf = (text: string): string | undefined => [...plainWordsOf(text)].at(-1)?.[0];

/** Whether a word of an article may be the one somebody is still writing: it starts like that, or what is written past it is the beginning of an ending («facturac» of «factur»). */
export function mayBecome(written: string): (term: string) => boolean {
  const [word] = [...plainWordsOf(written)].map(([plain]) => plain);
  if (word === undefined || word.length < MIN_WORD) return () => false;
  return (term) => term.startsWith(word) || (term.length >= MIN_STEM && word.startsWith(term) && ENDINGS.some((ending) => ending.startsWith(word.slice(term.length))));
}

/** Whether a title has every word of a text as it is written, the common ones and the short numbers too: «Cómo hacer un pedido» for «como hacer», «Factura 33» for «33». The last may be half written. */
export function wordedAs(text: string): (title: string) => boolean {
  const words = [...plainWordsOf(text)].map(([word]) => word);
  const last = words.pop();
  if (last === undefined) return () => false;
  return (title) => {
    const said = [...plainWordsOf(title)].map(([word]) => word);
    return words.every((word) => said.includes(word)) && said.some((word) => word === last || (last.length >= MIN_WORD && word.startsWith(last)));
  };
}

/** Where a link or an image points to, and the mark that opens a callout: nobody reads them. */
const withoutMarks = (markdown: string): string => markdown.replace(/\]\([^()\s]*\)/g, ' ').replace(/\[![A-Z]+\]/g, ' ');

export function articleTermsOf({ title, summary, text }: Pick<ArticleContent, 'title' | 'summary' | 'text'>): ArticleTerms {
  const terms = new Map<string, number>();
  for (const [source, weight] of [[title, TermWeight.TITLE], [summary, TermWeight.SUMMARY], [withoutMarks(text), TermWeight.TEXT]] as const) {
    for (const word of wordsOf(source)) {
      if (terms.size === MAX_ARTICLE_TERMS) return terms;
      if (!terms.has(word)) terms.set(word, terms.size < MAX_LEADING_TERMS ? weight : TermWeight.LATE);
    }
  }
  return terms;
}

/** The words of what its video says (ADR-0187), each worth as little as one that comes late in a text: whoever speaks says more than what the article is about. */
export function spokenTermsOf(lines: ReadonlyArray<{ readonly text: string }>): ArticleTerms {
  const terms = new Map<string, number>();
  for (const { text } of lines) {
    for (const word of wordsOf(text)) {
      if (terms.size === MAX_ARTICLE_TERMS) return terms;
      terms.set(word, TermWeight.LATE);
    }
  }
  return terms;
}

/** What the word counts for among those that tell what the article is about; nothing when it only comes late. */
export const leadingWeight = (terms: ArticleTerms | undefined, term: string): number => {
  const weight = terms?.get(term) ?? 0;
  return weight > TermWeight.LATE ? weight : 0;
};

/** How much a word tells some articles from others: the fewer say it, the more. */
export const rarityOf = (articles: number, saying: number): number => Math.log(1 + articles / Math.max(1, saying));
