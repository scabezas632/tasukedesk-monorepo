import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ArticleLanguage } from './article.js';
import { InvalidExamError } from './exam.errors.js';
import type { ExamFieldReason } from './exam.errors.js';
import { copyQuestionTranslation, isWhole, sameTranslations, translationsAfter } from './question-translation.js';
import type { QuestionTranslation, WrittenTranslation } from './question-translation.js';
import { parseLine } from './text-line.js';

/** What an exam is of (ADR-0170 §6): an article, or a course, at the end of it. */
export type ExamKind = 'ARTICLE' | 'COURSE';
/** One right option, one or more, or true or false. Nothing a person would have to correct. */
export type QuestionKind = 'ONE' | 'SEVERAL' | 'TRUE_FALSE';

// The values of ADR-0170 §6.
export const DEFAULT_PASS_MARK = 80;
export const DEFAULT_ATTEMPTS_PER_DAY = 3;
// Bounds it does not fix.
export const MAX_ATTEMPTS_PER_DAY = 10;
export const MAX_EXAM_QUESTIONS = 40;
export const MAX_QUESTION_TEXT = 300;
export const MIN_QUESTION_OPTIONS = 2;
export const MAX_QUESTION_OPTIONS = 6;
export const MAX_OPTION_TEXT = 200;

export const EXAM_CHANGED = 'knowledge.exam-changed';

export interface QuestionOption {
  readonly id: string;
  readonly text: string;
  readonly right: boolean;
}

/** What an editor asks. Never in an event, a log or the audit trail. */
export interface ExamQuestion {
  readonly id: string;
  readonly kind: QuestionKind;
  readonly text: string;
  /** None in one of true or false. */
  readonly options: readonly QuestionOption[];
  /** Which is right in one of true or false; `null` while nobody said it, and in the other kinds. */
  readonly answer: boolean | null;
  /** The article where whoever misses it reviews it. In the exam of an article it is that one, so `null`. */
  readonly reviewArticleId: string | null;
  /** What it says in other languages than that of its article or its course (ADR-0172 §6). */
  readonly translations: readonly QuestionTranslation[];
}

/** A question as an editor sends it. */
export type WrittenQuestion = Omit<ExamQuestion, 'translations'> & {
  /** Left out by who does not know of them, they stay as they are. */
  readonly translations?: readonly WrittenTranslation[] | undefined;
};

export interface ExamContent {
  /** Whether the customers are asked for it. While it is off, it may be half written. */
  readonly enabled: boolean;
  /** Which part of the questions has to be right, in percent. */
  readonly passMark: number;
  readonly attemptsPerDay: number;
  /** Whether each customer gets the questions, and the options of each, in random order. */
  readonly shuffled: boolean;
  /** Whether passing it gives a certificate (ADR-0170 §7). Never at the end of a course: finishing the course is what gives it. */
  readonly certificate: boolean;
  readonly questions: readonly ExamQuestion[];
}

export type WrittenExam = Omit<ExamContent, 'questions'> & { readonly questions: readonly WrittenQuestion[] };

/** `since`: the first number of the exam that asked it this way, so that how many people miss it never mixes it with what it said before. */
export type NumberedQuestion = ExamQuestion & { readonly since: number };

export interface ExamSnapshot extends ExamContent {
  /** That of its article or its course: each has one. */
  id: string;
  kind: ExamKind;
  productId: string;
  version: number;
  /** Which exam it is, from 1: another one once what it asks, or what it takes to pass, changes. */
  number: number;
  /** Whether the customers were asked for this number. */
  asked: boolean;
  questions: readonly NumberedQuestion[];
  /** The last time a person changed it, and who; `null` while nobody wrote it. */
  updatedAt: Date | null;
  updatedBy: string | null;
}

/** What the customers are told of an exam that is on, before they open it. */
export interface AskedExam {
  /** That of its article or its course. */
  readonly id: string;
  readonly questionCount: number;
  /** In percent. */
  readonly passMark: number;
}

/** What a customer chose in a question: the ids of its options, or `TRUE` or `FALSE`. */
export interface QuestionAnswer {
  readonly questionId: string;
  readonly chosen: readonly string[];
}

export interface ExamGrade {
  readonly right: number;
  readonly total: number;
  /** How many it takes. */
  readonly needed: number;
  readonly passed: boolean;
  /** The ids of the questions that were not right, in the order of the exam. */
  readonly missed: readonly string[];
}

/** A question as a customer gets it: without a hint of what is right. */
export interface AskedQuestion {
  readonly id: string;
  readonly kind: QuestionKind;
  readonly text: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly text: string }>;
}

const isCountUpTo = (max: number, value: number): boolean => Number.isInteger(value) && value >= 1 && value <= max;

function parseOptions(raw: readonly QuestionOption[]): Result<QuestionOption[], ExamFieldReason> {
  if (raw.length > MAX_QUESTION_OPTIONS) return Err('TOO_MANY');
  const options: QuestionOption[] = [];
  for (const option of raw) {
    const [id, text] = [canonicalUuid(option.id), parseLine(option.text, MAX_OPTION_TEXT)];
    if (id === undefined || options.some((other) => other.id === id)) return Err('INVALID');
    if (text.isErr()) return text;
    options.push({ id, text: text.unwrap(), right: option.right });
  }
  return Ok(options);
}

/** The question as it is stored, with only what its kind has, or the first rule it breaks. It may still be half written. `asked`: the questions as they were. */
function parseQuestion(raw: WrittenQuestion, of: ExamKind, asked: readonly ExamQuestion[]): Result<ExamQuestion, ExamFieldReason> {
  const { kind } = raw;
  const [id, text] = [canonicalUuid(raw.id), parseLine(raw.text, MAX_QUESTION_TEXT)];
  if (id === undefined) return Err('INVALID');
  if (text.isErr()) return text;
  const options = kind === 'TRUE_FALSE' ? Ok([]) : parseOptions(raw.options);
  if (options.isErr()) return options;
  if (kind === 'ONE' && options.unwrap().filter(({ right }) => right).length > 1) return Err('ANSWER');
  const reviewArticleId = of === 'ARTICLE' || raw.reviewArticleId === null ? null : canonicalUuid(raw.reviewArticleId);
  if (reviewArticleId === undefined) return Err('REVIEW');
  const words = { text: text.unwrap(), options: options.unwrap() };
  const translations = translationsAfter(asked.find((question) => question.id === id), words, raw.translations, { text: MAX_QUESTION_TEXT, option: MAX_OPTION_TEXT });
  if (translations.isErr()) return translations;
  return Ok({ id, kind, ...words, answer: kind === 'TRUE_FALSE' ? raw.answer : null, reviewArticleId, translations: translations.unwrap() });
}

function parseContent({ enabled, passMark, attemptsPerDay, shuffled, certificate, questions: raw }: WrittenExam, of: ExamKind, asked: readonly ExamQuestion[]): Result<ExamContent, InvalidExamError> {
  if (!isCountUpTo(100, passMark)) return Err(new InvalidExamError('passMark', 'INVALID'));
  if (!isCountUpTo(MAX_ATTEMPTS_PER_DAY, attemptsPerDay)) return Err(new InvalidExamError('attemptsPerDay', 'INVALID'));
  if (raw.length > MAX_EXAM_QUESTIONS) return Err(new InvalidExamError('questions', 'TOO_MANY'));
  const questions: ExamQuestion[] = [];
  for (const [index, one] of raw.entries()) {
    const parsed = parseQuestion(one, of, asked);
    if (parsed.isErr()) return Err(new InvalidExamError('questions', parsed.unwrapErr(), index + 1));
    const question = parsed.unwrap();
    if (questions.some(({ id }) => id === question.id)) return Err(new InvalidExamError('questions', 'INVALID', index + 1));
    questions.push(question);
  }
  return Ok({ enabled, passMark, attemptsPerDay, shuffled, certificate: certificate && of === 'ARTICLE', questions });
}

/** What a question lacks before a customer can answer it. */
function lackOf({ kind, text, options, answer, reviewArticleId }: ExamQuestion, of: ExamKind): ExamFieldReason | undefined {
  if (text === '') return 'REQUIRED';
  if (kind !== 'TRUE_FALSE' && (options.length < MIN_QUESTION_OPTIONS || options.some((option) => option.text === ''))) return 'OPTIONS';
  if (kind === 'TRUE_FALSE' ? answer === null : !options.some(({ right }) => right)) return 'ANSWER';
  return of === 'COURSE' && reviewArticleId === null ? 'REVIEW' : undefined;
}

function checkComplete({ questions }: ExamContent, of: ExamKind): Result<void, InvalidExamError> {
  if (questions.length === 0) return Err(new InvalidExamError('questions', 'REQUIRED'));
  for (const [index, question] of questions.entries()) {
    const lack = lackOf(question, of);
    if (lack !== undefined) return Err(new InvalidExamError('questions', lack, index + 1));
  }
  return Ok(undefined);
}

/** Whether both ask the same. The order of the options, where it is reviewed and what it says in other languages do not change what is asked. */
const asksTheSame = (a: ExamQuestion, b: ExamQuestion): boolean =>
  a.kind === b.kind &&
  a.text === b.text &&
  a.answer === b.answer &&
  a.options.length === b.options.length &&
  a.options.every((option) => b.options.some(({ id, text, right }) => id === option.id && text === option.text && right === option.right));

const sameContent = (a: ExamContent, b: ExamContent): boolean =>
  a.enabled === b.enabled &&
  a.passMark === b.passMark &&
  a.attemptsPerDay === b.attemptsPerDay &&
  a.shuffled === b.shuffled &&
  a.certificate === b.certificate &&
  a.questions.length === b.questions.length &&
  a.questions.every((question, index) => {
    const other = b.questions[index];
    return (
      other !== undefined &&
      other.id === question.id &&
      other.reviewArticleId === question.reviewArticleId &&
      asksTheSame(question, other) &&
      question.options.every(({ id }, at) => other.options[at]?.id === id) &&
      sameTranslations(question.translations, other.translations)
    );
  });

const rightChoiceOf = ({ kind, options, answer }: ExamQuestion): readonly string[] => (kind === 'TRUE_FALSE' ? (answer === null ? [] : [answer ? 'TRUE' : 'FALSE']) : options.filter(({ right }) => right).map(({ id }) => id));

/** Fisher and Yates, from the end. `random`: from 0 up to 1, without 1. */
function inRandomOrder<T>(items: readonly T[], random: () => number): T[] {
  const mixed = [...items];
  for (let last = mixed.length - 1; last > 0; last -= 1) {
    const other = Math.floor(random() * (last + 1));
    [mixed[last], mixed[other]] = [mixed[other] as T, mixed[last] as T];
  }
  return mixed;
}

const copyOf = (state: ExamSnapshot): ExamSnapshot => ({ ...state, questions: state.questions.map((question) => ({ ...question, options: question.options.map((option) => ({ ...option })), translations: question.translations.map(copyQuestionTranslation) })) });

/**
 * ADR-0170 §6: what an article, or a course at its end, asks before it is completed. Its editors save it whole, and the customers get what was saved at once. It is corrected here: what is right
 * never leaves for a browser. What each person passed is not here (`LearningProgressStore`), nor how each attempt went (`ExamAttemptStore`).
 */
export class Exam extends AggregateRoot<string> {
  private constructor(private state: ExamSnapshot) {
    super(state.id, state.version);
  }

  /** The one of an article or a course that nobody wrote: it is off and asks nothing. */
  static initial({ kind, id, productId }: { readonly kind: ExamKind; readonly id: string; readonly productId: string }): Exam {
    return new Exam({
      kind,
      id,
      productId,
      version: 0,
      number: 1,
      asked: false,
      enabled: false,
      passMark: DEFAULT_PASS_MARK,
      attemptsPerDay: DEFAULT_ATTEMPTS_PER_DAY,
      shuffled: true,
      certificate: false,
      questions: [],
      updatedAt: null,
      updatedBy: null,
    });
  }

  static fromSnapshot(snapshot: ExamSnapshot): Exam {
    return new Exam(copyOf(snapshot));
  }

  get kind(): ExamKind {
    return this.state.kind;
  }

  get productId(): string {
    return this.state.productId;
  }

  get enabled(): boolean {
    return this.state.enabled;
  }

  get number(): number {
    return this.state.number;
  }

  /** Nothing while it is off. */
  get offer(): AskedExam | undefined {
    const { id, enabled, questions, passMark } = this.state;
    return enabled ? { id, questionCount: questions.length, passMark } : undefined;
  }

  /** Whether whoever passes it now is given a certificate, once the academy has a name. */
  get certifies(): boolean {
    return this.state.enabled && this.state.certificate;
  }

  /** How many right answers it takes to pass. */
  get needed(): number {
    return Math.ceil((this.state.passMark * this.state.questions.length) / 100);
  }

  /** Replaces the whole content. Changes nothing, and records nothing, when it is what was already there. */
  change(next: WrittenExam, ctx: DomainContext): Result<void, InvalidExamError> {
    const { kind, productId } = this.state;
    const parsed = parseContent(next, kind, this.state.questions);
    if (parsed.isErr()) return parsed;
    const content = parsed.unwrap();
    const complete = content.enabled ? checkComplete(content, kind) : Ok(undefined);
    if (complete.isErr()) return complete;
    if (sameContent(content, this.state)) return Ok(undefined);
    const askedBefore = (question: ExamQuestion): NumberedQuestion | undefined => this.state.questions.find((other) => other.id === question.id && asksTheSame(other, question));
    const isAnother = content.passMark !== this.state.passMark || content.questions.length !== this.state.questions.length || content.questions.some((question) => askedBefore(question) === undefined);
    const number = this.state.number + (isAnother && this.state.asked ? 1 : 0);
    this.state = {
      ...this.state,
      ...content,
      number,
      asked: content.enabled || (this.state.asked && !isAnother),
      questions: content.questions.map((question) => ({ ...question, since: askedBefore(question)?.since ?? number })),
      updatedAt: ctx.now,
      updatedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null,
    };
    const subject = kind === 'ARTICLE' ? { articleId: this.id } : { courseId: this.id };
    this.record(eventOf(EXAM_CHANGED, { type: 'Exam', id: this.id, productId }, { ...subject, productId, enabled: content.enabled, number }, ctx));
    return Ok(undefined);
  }

  /** A question is right with exactly its right options. One that was not answered is missed, and what answers none of its questions counts for nothing. */
  grade(answers: readonly QuestionAnswer[]): ExamGrade {
    const canonical = (value: string): string => canonicalUuid(value) ?? value;
    const chosenIn = new Map(answers.map(({ questionId, chosen }) => [canonical(questionId), new Set(chosen.map(canonical))]));
    const missed = this.state.questions.filter((question) => {
      const [chosen, right] = [chosenIn.get(question.id) ?? new Set(), rightChoiceOf(question)];
      return chosen.size !== right.length || right.some((value) => !chosen.has(value));
    });
    const [total, needed] = [this.state.questions.length, this.needed];
    const right = total - missed.length;
    return { right, total, needed, passed: right >= needed, missed: missed.map(({ id }) => id) };
  }

  /** ADR-0172 §6: whether it is all said in this language, and up to date: never a part of it, so that no exam mixes two. */
  asksIn(language: ArticleLanguage | undefined): language is ArticleLanguage {
    const { questions } = this.state;
    return questions.length > 0 && questions.every(({ translations }) => translations.some((translation) => translation.language === language && isWhole(translation)));
  }

  /** Its questions in the words of this language when it asks in it, else in the original one. */
  questionsIn(language?: ArticleLanguage): readonly NumberedQuestion[] {
    const { questions } = copyOf(this.state);
    if (!this.asksIn(language)) return questions;
    return questions.map((question) => {
      const { text, options } = question.translations.find((translation) => translation.language === language) ?? question;
      return { ...question, text, options: question.options.map((option, at) => ({ ...option, text: options[at]?.text ?? option.text })) };
    });
  }

  /** What a customer is asked, in the order of the exam, or in one of `random` when it says so. */
  ask(random: () => number, language?: ArticleLanguage): readonly AskedQuestion[] {
    const inOrder = <T>(items: readonly T[]): readonly T[] => (this.state.shuffled ? inRandomOrder(items, random) : items);
    return inOrder(this.questionsIn(language)).map(({ id, kind, text, options }) => ({ id, kind, text, options: inOrder(options).map((option) => ({ id: option.id, text: option.text })) }));
  }

  toSnapshot(): ExamSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }
}
