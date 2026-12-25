import type { Exam, ExamArticle, ExamQuestion, SaveExamRequest } from '@tasuke/sdk';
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
export type ExamSubject = 'article' | 'path';
export type QuestionKind = ExamQuestion['kind'];
export const QUESTION_KINDS: readonly QuestionKind[] = ['ONE', 'SEVERAL', 'TRUE_FALSE'];

/** A question as it is written. What its kind does not have stays here while the page is open, in case the kind changes back, and is never sent. */
export type QuestionForm = Omit<ExamQuestion, 'asked' | 'missed'>;
export interface ExamForm {
  /** Whether the customers are asked for it. */
  enabled: boolean;
  /** As they are typed: a number being changed may be empty. */
  passMark: string;
  attemptsPerDay: string;
  shuffled: boolean;
  /** Whether passing it gives a certificate. Never at the end of a path, where finishing the path is what gives it. */
  certificate: boolean;
  questions: QuestionForm[];
}
export type ExamContent = Omit<SaveExamRequest, 'expectedVersion'>;

const copyOf = ({ id, kind, text, options, answer, reviewArticleId }: QuestionForm): QuestionForm => ({ id, kind, text, options: options.map((option) => ({ ...option })), answer, reviewArticleId });
/** The form of a saved exam, or a copy of one being written. */
export const examForm = ({ enabled, passMark, attemptsPerDay, shuffled, certificate, questions }: Pick<Exam, keyof ExamForm> | ExamForm): ExamForm => ({
  enabled,
  passMark: String(passMark),
  attemptsPerDay: String(attemptsPerDay),
  shuffled,
  certificate,
  questions: questions.map(copyOf),
});
export const examContent = ({ enabled, passMark, attemptsPerDay, shuffled, certificate, questions }: ExamForm): ExamContent => ({
  enabled,
  passMark: Number(passMark),
  attemptsPerDay: Number(attemptsPerDay),
  shuffled,
  certificate,
  questions: questions.map((question) => {
    const isTrueOrFalse = question.kind === 'TRUE_FALSE';
    return { ...copyOf(question), ...(isTrueOrFalse ? { options: [] } : { answer: null }) };
  }),
});
export const sameExam = (a: ExamForm, b: ExamForm): boolean => JSON.stringify(examContent(a)) === JSON.stringify(examContent(b));

/** How many right answers a mark takes, as the API counts them: 80 % of four questions is all of them. */
export const answersNeeded = (passMark: number, count: number): number => Math.ceil((passMark * count) / 100);

export type QuestionPart = 'text' | 'options' | 'review';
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
  if (asked && articles !== undefined && (question.reviewArticleId === null || isUnreviewed(question, articles))) faults.review = 'REVIEW';
  return faults;
}

/** Whether the article where a question of a path is reviewed is no longer among those of the path: whoever misses it is sent nowhere. */
export const isUnreviewed = ({ reviewArticleId }: Pick<QuestionForm, 'reviewArticleId'>, articles: readonly ExamArticle[]): boolean => reviewArticleId !== null && articles.every(({ id }) => id !== reviewArticleId);

/** While it is off it may be half written. Once the customers are asked for it, every question has to be one they can answer and, in a path (`articles`: those it has), review. */
export function examFaults({ enabled, passMark, attemptsPerDay, questions }: ExamForm, subject: ExamSubject, articles: readonly ExamArticle[]): ExamFaults {
  const byQuestion = questions.map((question) => [question.id, faultsOf(question, enabled, subject === 'path' ? articles : undefined)] as const).filter(([, faults]) => Object.keys(faults).length > 0);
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
/** `articles`: those of its path, if it is of one. With a single one there is nothing to choose. */
export const newQuestion = (articles: readonly ExamArticle[]): QuestionForm => ({
  id: crypto.randomUUID(),
  kind: 'ONE',
  text: '',
  options: [newOption(), newOption()],
  answer: null,
  reviewArticleId: articles.length === 1 ? (articles[0]?.id ?? null) : null,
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

export type ExamFormField = 'passMark' | 'attemptsPerDay' | 'questions';
const EXAM_FORM_FIELDS: readonly ExamFormField[] = ['passMark', 'attemptsPerDay', 'questions'];
export type ExamRefusal = FormRefusal<ExamFormField>;
export type ExamOutcome = FormOutcome<{ readonly version: number }, ExamFormField>;

/** The exam of an article or of a path through the BFF; a refusal of a change is an answer, never a rejection. A read rejects, as every read of the panel does. */
export function examActions(api: KnowledgeApi, subject: ExamSubject, id: string) {
  const url = `/api/knowledge/exams/${subject}/${encodeURIComponent(id)}`;
  return {
    read: async (): Promise<Exam> => (await api(url)) as Exam,
    /** `expectedVersion` is the version the agent read, 0 while nobody wrote it. */
    save: (expectedVersion: number, content: ExamContent): Promise<ExamOutcome> => attemptChange(api(url, { method: 'PUT', body: { ...content, expectedVersion } }), EXAM_FORM_FIELDS),
  };
}
export type ExamActions = ReturnType<typeof examActions>;
