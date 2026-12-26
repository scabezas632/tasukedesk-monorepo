// The exams of the in-memory fake (ADR-0170 §6). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It corrects them and counts their attempts as the real one does
// (`apps/api/src/knowledge/application/customer-exams.ts`), with the questions always in the same order.
import type { AnswerExamRequest, AskedQuestion, CustomerExam, OfferedExam } from '@tasuke/sdk';
import type { DemoExam, DemoQuestion } from './demo-articles.ts';

/** What an exam is of: its title, and the articles where its questions are reviewed. */
export interface Examined {
  readonly kind: CustomerExam['kind'];
  readonly title: string;
  readonly articles: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

interface Attempt {
  readonly answeredAt: string;
  readonly missed: readonly DemoQuestion[];
}

const DAY_MS = 86_400_000;
/** The one version of every exam. */
const NUMBER = 1;
const PER_DAY = 3;

/** The id of a question, or of one of its options: that of its exam with their places. */
const idOf = ({ of }: DemoExam, question: number, option = -1): string =>
  `${of.slice(0, 24)}${`${of.slice(-4)}${String(question + 1).padStart(2, '0')}${String(option + 1).padStart(2, '0')}`.padStart(12, '0')}`;

/** What to choose in each question to have it right, as the API takes it. */
const rightIn = (exam: DemoExam, { options, right }: DemoQuestion, at: number): string[] => right.map((answer) => (options.length === 0 ? answer : idOf(exam, at, options.indexOf(answer))));

export const rightAnswers = (exam: DemoExam): AnswerExamRequest['answers'] => exam.questions.map((question, at) => ({ questionId: idOf(exam, at), chosen: rightIn(exam, question, at) }));

export class FakeExams {
  private readonly exams: readonly DemoExam[];
  /** The last first. */
  private readonly attempts = new Map<string, readonly Attempt[]>();

  constructor(exams: readonly DemoExam[]) {
    this.exams = exams;
  }

  offered(customer: string, id: string): OfferedExam | null {
    const exam = this.find(id);
    return exam === undefined ? null : { questionCount: exam.questions.length, passMark: exam.passMark, passedAt: this.passedAt(customer, exam) };
  }

  /** Whether passing the exam of an article gives a certificate (§7). */
  certifies(id: string): boolean {
    return this.find(id)?.certificate === true;
  }

  view(customer: string, id: string, { kind, title, articles }: Examined, now: Date, hasCertificate: boolean): CustomerExam | undefined {
    const exam = this.find(id);
    if (exam === undefined) return undefined;
    const [made, passedAt, total, turn] = [this.madeBy(customer, exam), this.passedAt(customer, exam), exam.questions.length, this.turnOf(customer, exam, now)];
    const [needed, [last]] = [neededIn(exam), made];
    const reviewIn = ({ review }: DemoQuestion) => articles.find((article) => article.id.endsWith(review));
    return {
      id,
      kind,
      title,
      language: 'es',
      number: NUMBER,
      questionCount: total,
      needed,
      passedAt,
      hasCertificate,
      attemptsPerDay: PER_DAY,
      ...turn,
      questions: passedAt !== null || turn.attemptsLeft === 0 ? [] : exam.questions.map((question, at): AskedQuestion => ({ id: idOf(exam, at), kind: question.kind, text: question.text, options: question.options.map((text, option) => ({ id: idOf(exam, at, option), text })) })),
      last:
        last === undefined
          ? null
          : {
              answeredAt: last.answeredAt,
              right: total - last.missed.length,
              total,
              needed,
              passed: passes(exam, last),
              missed: last.missed.map((question) => {
                const article = reviewIn(question);
                return { text: question.text, article: article === undefined ? null : { id: article.id, title: article.title } };
              }),
            },
    } satisfies CustomerExam;
  }

  /** Corrects an attempt, or says why it is not. */
  answer(customer: string, id: string, { number, attempt, answers }: AnswerExamRequest, now: Date): 'EXAM_ALREADY_ANSWERED' | 'EXAM_CHANGED' | 'EXAM_ATTEMPTS_EXHAUSTED' | undefined {
    const exam = this.find(id);
    if (exam === undefined) return undefined;
    const turn = this.turnOf(customer, exam, now);
    if (this.passedAt(customer, exam) !== null || attempt < turn.attempt) return 'EXAM_ALREADY_ANSWERED';
    if (number !== NUMBER || attempt > turn.attempt) return 'EXAM_CHANGED';
    if (turn.attemptsLeft === 0) return 'EXAM_ATTEMPTS_EXHAUSTED';
    const missed = exam.questions.filter((question, at) => {
      const [chosen, right] = [new Set(answers.find(({ questionId }) => questionId === idOf(exam, at))?.chosen), rightIn(exam, question, at)];
      return chosen.size !== right.length || right.some((value) => !chosen.has(value));
    });
    this.attempts.set(`${customer} ${id}`, [{ answeredAt: now.toISOString(), missed }, ...this.madeBy(customer, exam)]);
    return undefined;
  }

  private find(id: string): DemoExam | undefined {
    return this.exams.find(({ of }) => of === id);
  }

  private madeBy(customer: string, { of }: DemoExam): readonly Attempt[] {
    return this.attempts.get(`${customer} ${of}`) ?? [];
  }

  private passedAt(customer: string, exam: DemoExam): string | null {
    return this.madeBy(customer, exam).find((attempt) => passes(exam, attempt))?.answeredAt ?? null;
  }

  /** An attempt counts for the 24 hours after it. */
  private turnOf(customer: string, exam: DemoExam, now: Date): Pick<CustomerExam, 'attempt' | 'attemptsLeft' | 'nextAttemptAt'> {
    const made = this.madeBy(customer, exam);
    const counting = made.map(({ answeredAt }) => new Date(answeredAt).getTime() + DAY_MS).filter((until) => until > now.getTime());
    const freed = counting[PER_DAY - 1];
    return { attempt: made.length + 1, attemptsLeft: Math.max(0, PER_DAY - counting.length), nextAttemptAt: freed === undefined ? null : new Date(freed).toISOString() };
  }
}

const neededIn = ({ passMark, questions }: DemoExam): number => Math.ceil((passMark * questions.length) / 100);
const passes = (exam: DemoExam, { missed }: Attempt): boolean => exam.questions.length - missed.length >= neededIn(exam);
