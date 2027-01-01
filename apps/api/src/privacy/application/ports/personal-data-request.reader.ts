import type { PersonalDataRequestSnapshot } from '../../domain/personal-data-request.js';

export interface PersonalDataRequestPage {
  readonly limit: number;
  /** The id of the last one of the page before. */
  readonly after?: string | undefined;
}

export interface PersonalDataRequestReader {
  /** The one that is due first, first; the oldest of those due on the same day. */
  open(page: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]>;
  /** The newest first. */
  closed(page: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]>;
  /** The ids of the tickets that an officer left out of an erasure for a legal reason, whatever became of the request. */
  keptTickets(): Promise<readonly string[]>;
}
