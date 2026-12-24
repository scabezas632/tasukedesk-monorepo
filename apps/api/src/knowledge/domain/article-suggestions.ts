import type { SuggestableArticle } from './article.repository.js';
import { ArticleReviewState, reviewStateOf } from './article-review.js';
import type { ArticleContent, ArticleLanguage } from './article.js';

/** ADR-0170 §4: how many articles a customer is offered before they send a request. */
export const MAX_SUGGESTIONS = 3;
/** Bounds ADR-0170 does not fix: how many different words of an article are compared (its title, its summary and the beginning of its text), and how many of what the customer writes. */
export const MAX_ARTICLE_TERMS = 300;
export const MAX_REQUEST_TERMS = 60;

/** What a word counts for by where the article says it. */
const [TITLE, SUMMARY, TEXT] = [4, 2, 1];
/** What an article of another topic has to say of what the customer writes: a word in its title or summary, or two in its text. */
const ENOUGH = SUMMARY;

/** The words of an article, each with the most it counts for. */
export type ArticleTerms = ReadonlyMap<string, number>;

/** The endings of Spanish and English that say the number, the gender or the tense, and not what is meant. The longest that leaves four letters is taken off. */
const ENDINGS = [
  'aciones', 'iciones', 'amiento', 'imiento', 'amente', 'acion', 'icion', 'mente', 'ieron', 'iendo', 'ando', 'aron', 'adas', 'ados', 'idas', 'idos', 'enes',
  'ada', 'ado', 'ida', 'ido', 'ing', 'ar', 'er', 'ir', 'as', 'es', 'os', 'an', 'en', 'ed', 'a', 'e', 'o', 's',
];
const MIN_WORD = 3;
const MIN_STEM = 4;

const stemOf = (word: string): string => {
  const ending = ENDINGS.find((candidate) => word.length - candidate.length >= MIN_STEM && word.endsWith(candidate));
  return ending === undefined ? word : word.slice(0, -ending.length);
};

/** The words every request has, whatever it is about. */
const COMMON = new Set(
  (
    'que para por con sin los las una uno unos del como esta este esto estos estas ese esa eso pero sus son hay mas muy ser fue era han nos les cuando donde porque desde hasta sobre entre tambien solo ' +
    'todo todos toda cada otra otro algo nada bien mal aqui ahi alli hoy ayer tengo tiene tienen puedo puede pueden quiero necesito debo debe hacer hace haciendo estoy estan estaba favor hola buenas ' +
    'buenos dias tardes noches gracias muchas saludos estimados estimado estimada ayuda ayudar ' +
    'the and for with that this these those from you your are not can cannot how what when where why which have has had was were but please hello thanks thank need want help does did get our out any all'
  )
    .split(' ')
    .map(stemOf),
);

/** The words of a text, without case, accents nor endings: how «Facturación» and «facturas» are the same one. */
function* wordsOf(text: string): Generator<string> {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  for (const [word] of plain.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (word.length < MIN_WORD) continue;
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

/** Where a link or an image points to, and the mark that opens a callout: nobody reads them. */
const withoutMarks = (markdown: string): string => markdown.replace(/\]\([^()\s]*\)/g, ' ').replace(/\[![A-Z]+\]/g, ' ');

export function articleTermsOf({ title, summary, text }: Pick<ArticleContent, 'title' | 'summary' | 'text'>): ArticleTerms {
  const terms = new Map<string, number>();
  for (const [source, weight] of [[title, TITLE], [summary, SUMMARY], [withoutMarks(text), TEXT]] as const) {
    for (const word of wordsOf(source)) {
      if (terms.size === MAX_ARTICLE_TERMS) return terms;
      if (!terms.has(word)) terms.set(word, weight);
    }
  }
  return terms;
}

export interface SuggestionQuery {
  /** What the customers of the product read now. */
  readonly articles: readonly SuggestableArticle[];
  readonly topics: ReadonlyArray<{ readonly id: string; readonly parentTopicId: string | null }>;
  readonly topicId?: string | undefined;
  /** `termsOf` what the customer has written so far. */
  readonly terms: readonly string[];
  readonly articleTerms: (articleId: string) => ArticleTerms | undefined;
  readonly language?: ArticleLanguage | undefined;
  readonly at: Date;
}

/** How far each topic that contains the chosen one is from it, itself included. */
function distancesFrom(topicId: string | undefined, topics: SuggestionQuery['topics']): ReadonlyMap<string, number> {
  const parents = new Map(topics.map((topic) => [topic.id, topic.parentTopicId]));
  const distances = new Map<string, number>();
  for (let id = topicId ?? null; id !== null && parents.has(id) && !distances.has(id); id = parents.get(id) ?? null) distances.set(id, distances.size);
  return distances;
}

/**
 * ADR-0170 §4: at most three articles for a request that is being written. Those of the chosen topic and of the ones above it always go first, and what the customer writes orders them; the
 * rest of the product comes after, and only when it says enough of what they write. An article whose review passed is not offered (§3). Pure: what the customer writes goes no further.
 */
export function suggestArticles({ articles, topics, topicId, terms, articleTerms, language, at }: SuggestionQuery): readonly SuggestableArticle[] {
  const distances = distancesFrom(topicId, topics);
  const offered = articles.filter((article) => reviewStateOf(article.reviewOn, at) !== ArticleReviewState.OVERDUE);
  const words = new Map(terms.length === 0 ? [] : offered.map((article) => [article.id, articleTerms(article.id)]));
  const rarity = new Map(terms.map((term) => [term, Math.log(1 + offered.length / Math.max(1, offered.filter((article) => words.get(article.id)?.has(term)).length))]));
  return offered
    .map((article) => {
      const said = terms.map((term) => [term, words.get(article.id)?.get(term) ?? 0] as const);
      return {
        article,
        distance: Math.min(...article.topicIds.map((id) => distances.get(id) ?? Infinity)),
        enough: said.reduce((sum, [, weight]) => sum + weight, 0) >= ENOUGH,
        score: said.reduce((sum, [term, weight]) => sum + weight * (rarity.get(term) ?? 0), 0),
      };
    })
    .filter(({ distance, enough }) => distance < Infinity || enough)
    .sort(
      (a, b) =>
        Number(b.distance < Infinity) - Number(a.distance < Infinity) ||
        b.score - a.score ||
        Number(b.article.language === language) - Number(a.article.language === language) ||
        (a.distance === b.distance ? 0 : a.distance - b.distance) || // two that are infinitely far are as far
        b.article.publishedAt.getTime() - a.article.publishedAt.getTime() ||
        (a.article.id < b.article.id ? 1 : -1),
    )
    .slice(0, MAX_SUGGESTIONS)
    .map(({ article }) => article);
}
