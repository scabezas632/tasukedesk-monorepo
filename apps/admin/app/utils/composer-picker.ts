/** One thing a composer can insert (a quick reply, an article), as its picker shows it. */
export interface PickerOption {
  readonly id: string;
  readonly title: string;
  /** What is typed to insert it, beside its title. */
  readonly code?: string;
  /** What it says, in two lines at most. */
  readonly text?: string;
  readonly facts: readonly string[];
}
