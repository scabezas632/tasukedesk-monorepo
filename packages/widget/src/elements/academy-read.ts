import { TasukeApiError } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import type { AcademyKey } from '../i18n/academy-messages.js';

/** Something the API answers, as it is now. */
export type Read<T> = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly reason: AcademyKey } | { readonly kind: 'ready'; readonly value: T };

export const LOADING = { kind: 'loading' } as const;

const GONE: Readonly<Partial<Record<string, AcademyKey>>> = {
  ACADEMY_SECTION_NOT_FOUND: 'academy.sectionGone',
  LEARNING_PATH_NOT_FOUND: 'academy.pathGone',
  EXAM_NOT_FOUND: 'academy.examGone',
  CERTIFICATE_NOT_FOUND: 'academy.certificateGone',
  COMPANY_PROGRESS_NOT_ALLOWED: 'academy.companyGone',
  COMPANY_PERSON_NOT_FOUND: 'academy.personGone',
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
