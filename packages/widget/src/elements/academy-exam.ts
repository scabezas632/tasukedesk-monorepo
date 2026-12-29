import { TasukeApiError } from '@tasuke/sdk';
import type { AskedQuestion, CustomerExam, OfferedExam } from '@tasuke/sdk';
import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { answerExam, readExam } from '../api/academy-api.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { Overlay } from './academy-overlay.js';
import type { AcademyHost } from './academy-courses.js';
import { isGone, LatestRead, LOADING, reasonOf } from './academy-read.js';
import type { Read } from './academy-read.js';

/** The exam of what is open: its title, and its language once known. */
export interface ExamToTake {
  /** That of its article or its course. */
  readonly id: string;
  readonly title: string;
  readonly language?: string | undefined;
}

/** The exam open, in place of its article or its course. */
export interface OpenExam extends ExamToTake {
  readonly content: Read<CustomerExam>;
  /** The questions are on screen; otherwise, how the last attempt went. */
  readonly asking: boolean;
  /** The question on screen, from 0. After the last one, what they answered is looked over before it is sent. */
  readonly at: number;
  /** They came to the question from what they were looking over, and go back to it. */
  readonly fixing: boolean;
  /** They tried to send it with questions unanswered: it says how many. */
  readonly checked: boolean;
  readonly sending: boolean;
  /** Why the answers could not be sent, when trying again may do. */
  readonly problem: AcademyKey | undefined;
  /** What became of what they sent, when it was not corrected. */
  readonly news: AcademyKey | undefined;
}

/** An exam as it opens, and as it is left after each thing the customer does in it. */
const QUIET = { fixing: false, checked: false, sending: false, problem: undefined, news: undefined } as const;

/** Answers that were not corrected, and never will be: what to say once it is known where the customer stands. */
const NEWS: Readonly<Partial<Record<string, AcademyKey>>> = { EXAM_ALREADY_ANSWERED: 'academy.examAnswered', EXAM_CHANGED: 'academy.examChanged', EXAM_ATTEMPTS_EXHAUSTED: 'academy.examNotSent' };

/** What a customer chose in the questions of an attempt. */
interface Draft extends Pick<CustomerExam, 'number' | 'attempt' | 'questions' | 'language'> {
  readonly chosen: ReadonlyMap<string, readonly string[]>;
}

const asksTheSame = (a: AskedQuestion, b: AskedQuestion): boolean =>
  a.kind === b.kind && a.text === b.text && a.options.length === b.options.length && a.options.every(({ id, text }) => b.options.some((option) => option.id === id && option.text === text));

/** The same question of the same exam in the other language (ADR-0172 §6): its texts differ, what is answered does not. */
const isTranslationOf = (a: AskedQuestion, b: AskedQuestion): boolean => a.kind === b.kind && a.options.length === b.options.length && a.options.every(({ id }) => b.options.some((option) => option.id === id));

/** The answers of `draft` that still hold: those to the same attempt, in what is asked as it was. */
function chosenFor({ number, attempt, questions, language }: CustomerExam, draft: Draft | undefined): Draft['chosen'] {
  if (draft?.attempt !== attempt) return new Map();
  // Across languages the texts cannot tell whether a question changed: only the number of the exam does.
  if (draft.language !== language && draft.number !== number) return new Map();
  return new Map([...draft.chosen].filter(([questionId]) => {
    const [before, now] = [draft.questions, questions].map((asked) => asked.find((question) => question.id === questionId));
    return before !== undefined && now !== undefined && (draft.language === language ? asksTheSame : isTranslationOf)(before, now);
  }));
}

/**
 * The exam a customer takes (ADR-0170 §6). The API corrects it, and says what is asked, how many attempts are left and how each one went. What they choose lives here alone until they send it, also
 * while they go back to the article or open another exam. `passed` is told of every exam that arrives passed, also when it was before.
 */
export class ExamTaker extends Overlay<OpenExam> {
  private readonly passed: (exam: CustomerExam) => void;
  private readonly read = new LatestRead();
  /** By the id of each exam: the answer to one may arrive once another is open. */
  private readonly drafts = new Map<string, Draft>();
  /** The question whose place in the list beside it was last put in sight. */
  private listed: number | undefined;

  constructor(host: Overlay<OpenExam>['host'], passed: (exam: CustomerExam) => void) {
    super(host);
    this.passed = passed;
  }

  /** The list of a long exam scrolls: where they are in it stays in sight. */
  override hostUpdated(): void {
    super.hostUpdated();
    const at = this.open?.asking === true ? this.open.at : undefined;
    if (at === this.listed) return;
    this.listed = at;
    for (const list of this.host.shadowRoot?.querySelectorAll<HTMLElement>('.exam-list, .cover-questions') ?? []) {
      const row = list.querySelector<HTMLElement>('[aria-current]');
      if (row !== null) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    }
  }

  take({ id, title, language }: ExamToTake): void {
    this.show({ ...QUIET, id, title, language, content: LOADING, asking: false, at: 0 });
    void this.load();
  }

  /** Reads the open exam again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.take(this.open);
  }

  /** The customer went back to its article or its course. What they chose stays. */
  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  /** It is another customer, or another academy. */
  forget(): void {
    this.drafts.clear();
    this.close();
  }

  /** The reading language changed (ADR-0172 §6): what is open is asked again, and stays where the customer was. */
  async follow(): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open === undefined) return;
    if (open.content.kind === 'loading') return this.load();
    if (open.content.kind !== 'ready' || open.sending) return;
    const content = await this.read.of(readExam(api, open.id, this.host.readingLanguage));
    if (content?.kind !== 'ready' || this.open?.id !== open.id) return;
    const { value: exam } = content;
    this.keep(exam);
    this.show({ ...this.open, title: exam.title, language: exam.language, content });
  }

  /** What they chose, as far as it still answers what is asked. */
  private keep(exam: CustomerExam): void {
    this.drafts.set(exam.id, { number: exam.number, attempt: exam.attempt, language: exam.language, questions: exam.questions, chosen: chosenFor(exam, this.drafts.get(exam.id)) });
  }

  /** «Intentar de nuevo». */
  tryAgain(): void {
    if (this.open === undefined) return;
    this.focusOn('#exam-step');
    this.show({ ...this.open, ...QUIET, asking: true, at: this.resumesAt });
  }

  /** To a question, or to what they answered, which comes after the last one. */
  goTo(at: number, fixing = false): void {
    if (this.open === undefined || this.open.sending) return;
    this.focusOn('#exam-step');
    this.show({ ...this.open, ...QUIET, at, fixing });
  }

  /** What the one button that goes on does: to the next question, back to what they answered from one of them, or to send it. */
  goOn(): void {
    const { open } = this;
    if (open?.content.kind !== 'ready') return;
    const last = open.content.value.questions.length;
    if (open.at === last) void this.send();
    else this.goTo(open.fixing ? last : open.at + 1);
  }

  /** That of the open exam. */
  private get draft(): Draft | undefined {
    return this.open === undefined ? undefined : this.drafts.get(this.open.id);
  }

  chosenIn(questionId: string): readonly string[] {
    return this.draft?.chosen.get(questionId) ?? [];
  }

  choose({ id, kind }: AskedQuestion, value: string, chosen: boolean): void {
    const { open, draft } = this;
    if (draft !== undefined && open?.sending === false) {
      const others = kind === 'SEVERAL' ? this.chosenIn(id).filter((other) => other !== value) : [];
      this.drafts.set(open.id, { ...draft, chosen: new Map([...draft.chosen, [id, chosen ? [...others, value] : others]]) });
    }
    this.host.requestUpdate();
  }

  /** The questions of the open exam without an answer. */
  get unanswered(): readonly AskedQuestion[] {
    return this.draft?.questions.filter(({ id }) => this.chosenIn(id).length === 0) ?? [];
  }

  /** Where they go on from: the first question without an answer, or what they answered once there is none. */
  private get resumesAt(): number {
    const [questions, [first]] = [this.draft?.questions ?? [], this.unanswered];
    return first === undefined ? questions.length : questions.indexOf(first);
  }

  private async send(): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open?.content.kind !== 'ready' || open.sending) return;
    if (this.unanswered.length > 0) {
      this.focusOn('.answer.missing');
      return this.show({ ...open, ...QUIET, checked: true });
    }
    this.show({ ...open, ...QUIET, sending: true });
    const { id, number, attempt, questions, language } = open.content.value;
    try {
      const exam = await answerExam(api, id, { number, attempt, ...(language === undefined ? {} : { language }), answers: questions.map((question) => ({ questionId: question.id, chosen: [...this.chosenIn(question.id)] })) });
      if (api !== this.host.api) return;
      if (this.open?.id === id) this.read.drop(); // what was asked before this one is older
      this.arrived(exam, false);
    } catch (error) {
      if (api !== this.host.api || this.open?.id !== id) return;
      const news = error instanceof TasukeApiError ? NEWS[error.code] : undefined;
      if (news !== undefined) return this.load(news);
      const reason = reasonOf(error);
      if (isGone(reason)) this.failed(this.open, { kind: 'error', reason });
      else this.show({ ...this.open, sending: false, problem: reason });
    }
  }

  private async load(news?: AcademyKey): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open === undefined) return;
    const content = await this.read.of(readExam(api, open.id, this.host.readingLanguage));
    if (content === undefined) return; // they left
    if (content.kind !== 'ready') return this.failed(open, content);
    const { value: exam } = content;
    this.arrived(exam, exam.last === null || chosenFor(exam, this.draft).size > 0 || news === 'academy.examChanged', news);
  }

  /** There is no exam to show, for now or for good. */
  private failed(open: OpenExam, content: Read<CustomerExam>): void {
    if (open.sending) this.moveTo('h2');
    this.show({ ...open, content, sending: false });
  }

  /** The exam as the customer has it now. By then they may be looking at another, or at none. `asking`: they go on with the questions, when there are some. */
  private arrived(exam: CustomerExam, asking: boolean, news?: AcademyKey): void {
    const { open } = this;
    this.keep(exam);
    if (exam.passedAt !== null) this.passed(exam);
    if (open?.id !== exam.id) return;
    const asks = asking && exam.questions.length > 0;
    if (open.sending) this.moveTo(asks ? '#exam-step' : '#exam-result');
    else if (!asks && this.host.shadowRoot?.activeElement?.id === 'exam-name') this.focusOn('#exam-result'); // the title it had goes
    this.show({ ...open, ...QUIET, content: { kind: 'ready', value: exam }, asking: asks, at: this.resumesAt, news });
  }
}

/** What an exam takes, said before it is opened. */
export const aboutExam = (host: AcademyHost, { questionCount, passMark }: OfferedExam): string =>
  host.t('academy.examAbout', { questions: questionCount === 1 ? host.t('academy.oneQuestion') : host.t('academy.manyQuestions', { count: String(questionCount) }), mark: String(passMark) });

/** The exam of the article they read, where «Marcar como leído» is in the others, and whether passing it gives a certificate (§7). Parts `exam` and `take-exam`. */
export function renderExamOffer(host: AcademyHost, exam: OfferedExam, certifies: boolean, weight: 'action' | 'secondary', take: (origin: Element) => void): TemplateResult {
  return html`<section class="exam" part="exam" aria-labelledby="exam-title">
    <h3 id="exam-title">${host.t('academy.exam')}</h3>
    <p id="exam-takes">${aboutExam(host, exam)} ${certifies ? host.t('academy.examCertificate') : nothing}</p>
    <button type="button" class=${weight} part="take-exam" aria-describedby="exam-takes" @click=${(event: Event) => take(event.currentTarget as Element)}>${host.t('academy.takeExam')}</button>
  </section>`;
}
