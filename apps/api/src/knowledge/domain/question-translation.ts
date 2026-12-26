import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from './article.js';
import type { ArticleLanguage } from './article.js';
import { parseLine } from './text-line.js';

/** What a question says, whatever the language: its words, and those of each of its options. */
export interface QuestionWords {
  readonly text: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly text: string }>;
}

/** ADR-0172 §6: a question in another language. What is right in it, and all the rest, are there once. Never in an event, a log or the audit trail. */
export interface QuestionTranslation extends QuestionWords {
  readonly language: ArticleLanguage;
  /** The pieces the question changed since, that nobody corrected here nor said that still hold: an option by its id, the question itself by ''. */
  readonly behind: readonly string[];
}

/** As an editor sends it. An option that is left out has no words yet. */
export interface WrittenTranslation extends QuestionWords {
  readonly language: ArticleLanguage;
  /** «Sigue al día»: they say so of the question as they send it. */
  readonly confirmed?: boolean | undefined;
}

export interface QuestionBounds {
  readonly text: number;
  readonly option: number;
}

/** Every piece of what a question says: under no id, its words. */
const piecesOf = ({ text, options }: QuestionWords): ReadonlyMap<string, string> => new Map([['', text], ...options.map(({ id, text: words }) => [id, words] as const)]);

/** «Por actualizar»: it says something that the question does not say any more. */
export const isOutdatedQuestion = ({ behind }: Pick<QuestionTranslation, 'behind'>): boolean => behind.length > 0;

/** Whether all of it is said, and says what the question asks now. */
export const isWhole = (translation: QuestionTranslation): boolean => !isOutdatedQuestion(translation) && [...piecesOf(translation).values()].every((words) => words !== '');

/** The question before and now, and its translation before and now. Each piece is corrected on its own, and adding what it did not say yet corrects nothing. */
function piecesBehind(before: QuestionWords, question: QuestionWords, had: QuestionTranslation, next: QuestionWords): readonly string[] {
  const [was, is, said, says] = [before, question, had, next].map(piecesOf) as [ReadonlyMap<string, string>, ReadonlyMap<string, string>, ReadonlyMap<string, string>, ReadonlyMap<string, string>];
  const changed = (piece: string): boolean => had.behind.includes(piece) || (was.has(piece) && was.get(piece) !== is.get(piece));
  return [...is.keys()].filter((piece) => (said.get(piece) ?? '') !== '' && says.get(piece) === said.get(piece) && changed(piece));
}

/**
 * The translations a question is left with, each with an option for each of the question, in its order; or the first rule they break. `written`: none for who does not know of them, who leaves
 * them as they were. `before`: the question as it was.
 */
export function translationsAfter(
  before: (QuestionWords & { readonly translations: readonly QuestionTranslation[] }) | undefined,
  question: QuestionWords,
  written: readonly WrittenTranslation[] | undefined,
  max: QuestionBounds,
): Result<QuestionTranslation[], 'INVALID' | 'TOO_LONG'> {
  const translations: QuestionTranslation[] = [];
  for (const { language, confirmed, ...words } of written ?? (before?.translations ?? []).map(({ language, text, options }): WrittenTranslation => ({ language, text, options }))) {
    if (!ARTICLE_LANGUAGES.includes(language) || translations.some((other) => other.language === language)) return Err('INVALID');
    const text = parseLine(words.text, max.text);
    if (text.isErr()) return text;
    const said = new Map<string, string>();
    for (const option of words.options) {
      const line = parseLine(option.text, max.option);
      if (line.isErr()) return line;
      said.set(canonicalUuid(option.id) ?? option.id, line.unwrap());
    }
    const next = { text: text.unwrap(), options: question.options.map(({ id }) => ({ id, text: said.get(id) ?? '' })) };
    if ([...piecesOf(next).values()].every((piece) => piece === '')) continue;
    const had = before?.translations.find((translation) => translation.language === language);
    translations.push({ language, ...next, behind: before === undefined || had === undefined || confirmed === true ? [] : piecesBehind(before, question, had, next) });
  }
  return Ok(translations);
}

const sameWords = (a: QuestionWords, b: QuestionWords): boolean => a.text === b.text && a.options.length === b.options.length && a.options.every(({ id, text }, at) => b.options[at]?.id === id && b.options[at]?.text === text);

export const sameTranslations = (a: readonly QuestionTranslation[], b: readonly QuestionTranslation[]): boolean =>
  a.length === b.length && a.every((one) => b.some((other) => other.language === one.language && other.behind.length === one.behind.length && other.behind.every((piece) => one.behind.includes(piece)) && sameWords(one, other)));

export const copyQuestionTranslation = (translation: QuestionTranslation): QuestionTranslation => ({ ...translation, options: translation.options.map((option) => ({ ...option })), behind: [...translation.behind] });
