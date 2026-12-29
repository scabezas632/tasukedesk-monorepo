import type { ArticleLanguage, Exam, ExamArticle, ExamQuestion, SaveExamRequest } from '@tasuke/sdk';
import { attemptChange } from './articles';
import type { FormOutcome, FormRefusal, KnowledgeApi } from './articles';
import { characterCount } from './product-config';

/** The exams of Dojo (ADR-0170 §6): what a form holds and checks, and the calls through the BFF. The API corrects them, and judges the rest. */

// The limits of the API, written again: the panel only imports the SDK.
export const MAX_EXAM_QUESTIONS = 40;
export const MAX_QUESTION_TEXT = 300;
export const MIN_QUESTION_OPTIONS = 2;
export const MAX_QUESTION_OPTIONS = 6;
export const MAX_OPTION_TEXT = 200;
export const MAX_ATTEMPTS_PER_DAY = 10;

/** What an exam is of, as its address names it. */
export type ExamSubject = 'article' | 'course';
export type QuestionKind = ExamQuestion['kind'];
export const QUESTION_KINDS: readonly QuestionKind[] = ['ONE', 'SEVERAL', 'TRUE_FALSE'];

/** What a question says in another language than that of its article or course (ADR-0172 §6). `confirmed`: «Sigue al día», which is told once. */
export interface QuestionTranslation {
  readonly language: ArticleLanguage;
  readonly text: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  readonly confirmed?: boolean;
}
/** A question as it is written. What its kind does not have stays here while the page is open, in case the kind changes back, and is never sent. */
export type QuestionForm = Omit<ExamQuestion, 'asked' | 'missed' | 'translations'> & { translations: readonly QuestionTranslation[] };
export interface ExamForm {
  /** Whether the customers are asked for it. */
  enabled: boolean;
  /** As they are typed: a number being changed may be empty. */
  passMark: string;
  attemptsPerDay: string;
  shuffled: boolean;
  /** Whether passing it gives a certificate. Never at the end of a course, where finishing the course is what gives it. */
  certificate: boolean;
  questions: QuestionForm[];
}
export type ExamContent = Omit<SaveExamRequest, 'expectedVersion'>;

const copyOf = ({ id, kind, text, options, answer, reviewArticleId, translations }: QuestionForm): QuestionForm => ({
  id,
  kind,
  text,
  options: options.map((option) => ({ ...option })),
  answer,
  reviewArticleId,
  translations: translations.map(({ language, text: said, options: each, confirmed }) => ({ language, text: said, options: each.map((option) => ({ ...option })), ...(confirmed === true ? { confirmed } : {}) })),
});
/** The form of a saved exam, or a copy of one being written. Its article may have become of the language a question was translated to (`language`): the API takes no translation to the original one. */
export const examForm = ({ enabled, passMark, attemptsPerDay, shuffled, certificate, questions, language }: (Pick<Exam, keyof ExamForm> | ExamForm) & { readonly language?: ArticleLanguage }): ExamForm => ({
  enabled,
  passMark: String(passMark),
  attemptsPerDay: String(attemptsPerDay),
  shuffled,
  certificate,
  questions: questions.map(copyOf).map((question) => ({ ...question, translations: question.translations.filter((translation) => translation.language !== language) })),
});
export const examContent = ({ enabled, passMark, attemptsPerDay, shuffled, certificate, questions }: ExamForm): ExamContent => ({
  enabled,
  passMark: Number(passMark),
  attemptsPerDay: Number(attemptsPerDay),
  shuffled,
  certificate,
  questions: questions.map((question) => {
    const isTrueOrFalse = question.kind === 'TRUE_FALSE';
    return { ...copyOf(question), ...(isTrueOrFalse ? { options: [] } : { answer: null }), translations: translationsOf(question) };
  }),
});
/** Those that say something, each with a text for every option of the question. */
const translationsOf = (question: QuestionForm): SaveExamRequest['questions'][number]['translations'] =>
  question.translations.flatMap(({ language, confirmed }) => {
    const { text, options } = wordsIn(question, language);
    return [text, ...options.map((option) => option.text)].every((words) => words.trim() === '') ? [] : [{ language, text, options, ...(confirmed === true ? { confirmed } : {}) }];
  });
export const sameExam = (a: ExamForm, b: ExamForm): boolean => JSON.stringify(examContent(a)) === JSON.stringify(examContent(b));

/** How many right answers a mark takes, as the API counts them: 80 % of four questions is all of them. */
export const answersNeeded = (passMark: number, count: number): number => Math.ceil((passMark * count) / 100);

export type QuestionPart = 'text' | 'options' | 'review' | 'translation';
/** What is wrong with a question, in each of its parts: a reason of the API, found here first so that the agent need not wait for it. */
export type QuestionFaults = Partial<Record<QuestionPart, string>>;
/** The part of a question that a refusal of the API is about: it names the question and the reason. */
export const partRefused = (reason: string): QuestionPart => (reason === 'REVIEW' ? 'review' : reason === 'OPTIONS' || reason === 'ANSWER' ? 'options' : 'text');
export interface ExamFaults {
  passMark?: 'INVALID';
  attemptsPerDay?: 'INVALID';
  questions?: 'REQUIRED';
  /** By the id of the question. */
  byQuestion: Record<string, QuestionFaults>;
}

const isWholeUpTo = (max: number, typed: string): boolean => /^\d+$/.test(typed.trim()) && Number(typed) >= 1 && Number(typed) <= max;

function faultOfOptions({ kind, options, answer }: QuestionForm, asked: boolean): QuestionFaults['options'] {
  if (kind === 'TRUE_FALSE') return asked && answer === null ? 'ANSWER' : undefined;
  if (options.some(({ text }) => characterCount(text.trim()) > MAX_OPTION_TEXT)) return 'TOO_LONG';
  if (!asked) return undefined;
  if (options.length < MIN_QUESTION_OPTIONS || options.some(({ text }) => text.trim() === '')) return 'OPTIONS';
  return options.some(({ right }) => right) ? undefined : 'ANSWER';
}

function faultsOf(question: QuestionForm, asked: boolean, articles: readonly ExamArticle[] | undefined): QuestionFaults {
  const [length, options] = [characterCount(question.text.trim()), faultOfOptions(question, asked)];
  const faults: QuestionFaults = {};
  if (length > MAX_QUESTION_TEXT) faults.text = 'TOO_LONG';
  else if (asked && length === 0) faults.text = 'REQUIRED';
  if (options !== undefined) faults.options = options;
  if (question.translations.some(({ text, options: said }) => characterCount(text.trim()) > MAX_QUESTION_TEXT || said.some((option) => characterCount(option.text.trim()) > MAX_OPTION_TEXT))) faults.translation = 'TOO_LONG';
  if (asked && articles !== undefined && (question.reviewArticleId === null || isUnreviewed(question, articles))) faults.review = 'REVIEW';
  return faults;
}

/** Whether the article where a question of a course is reviewed is no longer among those of the course: whoever misses it is sent nowhere. */
export const isUnreviewed = ({ reviewArticleId }: Pick<QuestionForm, 'reviewArticleId'>, articles: readonly ExamArticle[]): boolean => reviewArticleId !== null && articles.every(({ id }) => id !== reviewArticleId);

/** While it is off it may be half written. Once the customers are asked for it, every question has to be one they can answer and, in a course (`articles`: those it has), review. */
export function examFaults({ enabled, passMark, attemptsPerDay, questions }: ExamForm, subject: ExamSubject, articles: readonly ExamArticle[]): ExamFaults {
  const byQuestion = questions.map((question) => [question.id, faultsOf(question, enabled, subject === 'course' ? articles : undefined)] as const).filter(([, faults]) => Object.keys(faults).length > 0);
  return {
    ...(isWholeUpTo(100, passMark) ? {} : { passMark: 'INVALID' }),
    ...(isWholeUpTo(MAX_ATTEMPTS_PER_DAY, attemptsPerDay) ? {} : { attemptsPerDay: 'INVALID' }),
    ...(enabled && questions.length === 0 ? { questions: 'REQUIRED' } : {}),
    byQuestion: Object.fromEntries(byQuestion),
  };
}
export const isFaultless = ({ byQuestion, ...rest }: ExamFaults): boolean => Object.keys(rest).length === 0 && Object.keys(byQuestion).length === 0;

/** Worth correcting: at least half of those it was asked to missed it, and at least two people did, so one slip says nothing. */
export const isOftenMissed = ({ asked, missed }: { readonly asked: number; readonly missed: number }): boolean => missed >= 2 && missed * 2 >= asked;

export const newOption = (): QuestionForm['options'][number] => ({ id: crypto.randomUUID(), text: '', right: false });
/** `articles`: those of its course, if it is of one. With a single one there is nothing to choose. */
export const newQuestion = (articles: readonly ExamArticle[]): QuestionForm => ({
  id: crypto.randomUUID(),
  kind: 'ONE',
  text: '',
  options: [newOption(), newOption()],
  answer: null,
  reviewArticleId: articles.length === 1 ? (articles[0]?.id ?? null) : null,
  translations: [],
});
/** Says whether an option is right. With a single right one, it takes the place of the one before. */
export const withRight = (question: QuestionForm, optionId: string, right: boolean): QuestionForm => ({
  ...question,
  options: question.options.map((option) => (option.id === optionId ? { ...option, right } : question.kind === 'ONE' ? { ...option, right: false } : option)),
});
/** Of several right options only the first is left when there may be just one. */
export function questionOfKind(question: QuestionForm, kind: QuestionKind): QuestionForm {
  const first = question.options.find(({ right }) => right);
  return kind === 'ONE' && first !== undefined ? withRight({ ...question, kind }, first.id, true) : { ...question, kind };
}

interface Words {
  readonly text: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly text: string }>;
}
/** What a question says in another language, with a text for each of its options: empty where nobody wrote it yet. */
export function wordsIn({ kind, options, translations }: QuestionForm, language: ArticleLanguage): { text: string; options: Array<{ id: string; text: string }> } {
  const said = translations.find((translation) => translation.language === language);
  return { text: said?.text ?? '', options: kind === 'TRUE_FALSE' ? [] : options.map(({ id }) => ({ id, text: said?.options.find((option) => option.id === id)?.text ?? '' })) };
}
function translate(question: QuestionForm, language: ArticleLanguage, change: (translation: QuestionTranslation) => QuestionTranslation): QuestionForm {
  const said = question.translations.find((translation) => translation.language === language) ?? { language, text: '', options: [] };
  return { ...question, translations: [...question.translations.filter((translation) => translation.language !== language), change(said)] };
}
export const withWords = (question: QuestionForm, language: ArticleLanguage, text: string): QuestionForm => translate(question, language, (said) => ({ ...said, text }));
export const withOptionWords = (question: QuestionForm, language: ArticleLanguage, optionId: string, text: string): QuestionForm =>
  translate(question, language, (said) => ({ ...said, options: [...said.options.filter(({ id }) => id !== optionId), { id: optionId, text }] }));
/** «Sigue al día»: what changed in the question does not change what its translation says. */
export const withConfirmed = (question: QuestionForm, language: ArticleLanguage): QuestionForm => translate(question, language, (said) => ({ ...said, confirmed: true }));

/** Every piece of what is said: under no id, the question. */
const piecesOf = ({ text, options }: Words): ReadonlyMap<string, string> => new Map([['', text.trim()], ...options.map((option) => [option.id, option.text.trim()] as const)]);
const originalOf = ({ kind, text, options }: Pick<QuestionForm, 'kind' | 'text' | 'options'>): Words => ({ text, options: kind === 'TRUE_FALSE' ? [] : options });
const unconfirmed = ({ language, text, options }: QuestionTranslation): QuestionTranslation => ({ language, text, options });

/** A question as somebody just wrote it: that its translation still holds was said of other words. */
export function reworded(before: QuestionForm, question: QuestionForm): QuestionForm {
  const [was, is] = [piecesOf(originalOf(before)), piecesOf(originalOf(question))];
  return [...is].every(([piece, words]) => was.get(piece) === words) ? question : { ...question, translations: question.translations.map(unconfirmed) };
}
/** The form once what it confirmed was saved (`saved`): it is not said again. */
export const withoutConfirmed = (form: ExamForm, saved: ExamForm): ExamForm => ({
  ...form,
  questions: form.questions.map((question) => {
    const told = saved.questions.find(({ id }) => id === question.id)?.translations.some(({ confirmed }) => confirmed === true) === true;
    return told ? { ...question, translations: question.translations.map(unconfirmed) } : question;
  }),
});

/** How far the translation of a question, or of a whole exam, is: only a `whole` one is asked. */
export type TranslationState = 'missing' | 'partial' | 'outdated' | 'whole';
/** As the API judges it, before it is saved. `saved`: the question as the API has it, if it does. */
export function translationState(question: QuestionForm, language: ArticleLanguage, saved: Pick<ExamQuestion, 'kind' | 'text' | 'options' | 'translations'> | undefined): TranslationState {
  const says = piecesOf(wordsIn(question, language));
  const words = [...says.values()];
  if (words.every((piece) => piece === '')) return 'missing';
  const had = saved?.translations.find((translation) => translation.language === language);
  if (saved !== undefined && had !== undefined && !question.translations.some((translation) => translation.language === language && translation.confirmed === true)) {
    const [was, is, said] = [piecesOf(originalOf(saved)), piecesOf(originalOf(question)), piecesOf(had)];
    const corrected = (piece: string): boolean => says.get(piece) !== said.get(piece);
    const spoken = [...is.keys()].filter((piece) => (said.get(piece) ?? '') !== '');
    if (spoken.some((piece) => was.has(piece) && was.get(piece) !== is.get(piece) && !corrected(piece)) || (had.outdated && !spoken.some(corrected))) return 'outdated';
  }
  return words.includes('') ? 'partial' : 'whole';
}
/** Of the whole exam, or nothing while it asks nothing. What was left behind is said first: it was right once. */
export function examTranslationState(questions: readonly QuestionForm[], language: ArticleLanguage, saved: readonly ExamQuestion[]): TranslationState | undefined {
  const states = questions.map((question) => translationState(question, language, saved.find(({ id }) => id === question.id)));
  if (states.length === 0) return undefined;
  if (states.includes('outdated')) return 'outdated';
  return (['missing', 'whole'] as const).find((state) => states.every((one) => one === state)) ?? 'partial';
}

export type ExamFormField = 'passMark' | 'attemptsPerDay' | 'questions';
const EXAM_FORM_FIELDS: readonly ExamFormField[] = ['passMark', 'attemptsPerDay', 'questions'];
export type ExamRefusal = FormRefusal<ExamFormField>;
export type ExamOutcome = FormOutcome<{ readonly version: number }, ExamFormField>;

/** The exam of an article or of a course through the BFF; a refusal of a change is an answer, never a rejection. A read rejects, as every read of the panel does. */
export function examActions(api: KnowledgeApi, subject: ExamSubject, id: string) {
  const url = `/api/knowledge/exams/${subject}/${encodeURIComponent(id)}`;
  return {
    read: async (): Promise<Exam> => (await api(url)) as Exam,
    /** `expectedVersion` is the version the agent read, 0 while nobody wrote it. */
    save: (expectedVersion: number, content: ExamContent): Promise<ExamOutcome> => attemptChange(api(url, { method: 'PUT', body: { ...content, expectedVersion } }), EXAM_FORM_FIELDS),
  };
}
export type ExamActions = ReturnType<typeof examActions>;
