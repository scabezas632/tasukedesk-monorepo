import type { StatusCategoryName } from './ticket-query';

/** A tab on the head of a queue (`QueueTabs`). */
export interface QueueTab {
  readonly id: string;
  readonly label: string;
  /** The status of a ticket it lists, for its seal. */
  readonly category?: StatusCategoryName | undefined;
  /** How many it lists, once known, and the same for a screen reader. */
  readonly count?: string | undefined;
  readonly said?: string | undefined;
}
