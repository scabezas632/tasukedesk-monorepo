import { TasukeApiError } from '@tasuke/sdk';
import type { TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { AcademyHost } from './academy-courses.js';
import { renderState } from './state-view.js';

/** Something the API answers, as it is now. */
export type Read<T> = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly reason: AcademyKey } | { readonly kind: 'ready'; readonly value: T };

export const LOADING = { kind: 'loading' } as const;

const GONE: Readonly<Partial<Record<string, AcademyKey>>> = {
  ACADEMY_SECTION_NOT_FOUND: 'academy.sectionGone',
  COURSE_NOT_FOUND: 'academy.courseGone',
  LEARNING_PATH_NOT_FOUND: 'academy.learningPathGone',
  EXAM_NOT_FOUND: 'academy.examGone',
  CERTIFICATE_NOT_FOUND: 'academy.certificateGone',
  COMPANY_PROGRESS_NOT_ALLOWED: 'academy.companyGone',
  COMPANY_PERSON_NOT_FOUND: 'academy.personGone',
  COMPANY_SUBJECT_NOT_FOUND: 'academy.subjectGone',
};
/** What only the academy has words for. */
const OWN: Readonly<Partial<Record<string, AcademyKey>>> = { ...GONE, EXAM_REQUIRED: 'academy.examRequired', CERTIFICATE_NAME_MISSING: 'academy.nameMissing' };

/** What is not there would not be there again. */
export const isGone = (reason: AcademyKey): boolean => Object.values(GONE).includes(reason);

/** What the customer is told of a failure. */
export const reasonOf = (error: unknown): AcademyKey => (error instanceof TasukeApiError ? OWN[error.code] : undefined) ?? errorKeyOf(error);

export const settled = <T>(answer: Promise<T>): Promise<Read<T>> =>
  answer.then(
    (value): Read<T> => ({ kind: 'ready', value }),
    (error: unknown): Read<T> => ({ kind: 'error', reason: reasonOf(error) }),
  );

/**
 * What is said in place of what is not read: that it loads, or why it cannot be read, with a way to ask again while it could be there. «Reintentar» goes once pressed, so the focus goes to the
 * title of what is asked for, which stays.
 */
export function renderUnread(host: AcademyHost, content: Exclude<Read<unknown>, { readonly kind: 'ready' }>, ask: () => void): TemplateResult {
  if (content.kind === 'loading') return renderState<AcademyKey>(host, { kind: 'loading', shape: 'list' });
  const retry = (): void => {
    host.shadowRoot?.querySelector('h2')?.focus();
    ask();
  };
  return renderState<AcademyKey>(host, { kind: 'error', textKey: content.reason, ...(isGone(content.reason) ? { pose: 'searching' } : { retry }) });
}

/** Something that is asked for again before it answered: only the last answer asked for is given. */
export class LatestRead {
  private asked = 0;

  async of<T>(answer: Promise<T>): Promise<Read<T> | undefined> {
    const asked = (this.asked += 1);
    const read = await settled(answer);
    return asked === this.asked ? read : undefined;
  }

  /** What is on its way is for nobody now. */
  drop(): void {
    this.asked += 1;
  }
}
