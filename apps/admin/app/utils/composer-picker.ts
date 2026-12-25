import type { IconName } from '../components/ui/icons';

/** One thing a composer can insert (a quick reply, an article), as its picker shows it. */
export interface PickerOption {
  readonly id: string;
  readonly title: string;
  /** What is typed to insert it, beside its title. */
  readonly code?: string;
  /** What it says, in two lines at most. */
  readonly text?: string;
  readonly facts: readonly string[];
  /** The group it is listed in, by its name; options of one group come together. */
  readonly group?: string;
  /** Something to know before choosing it, in words and, with a tone, a picture. */
  readonly mark?: { readonly text: string; readonly icon?: IconName; readonly tone?: 'warning' | 'success' };
  /** The list does not open on it while another one is not marked so. */
  readonly avoid?: boolean;
}
