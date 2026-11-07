import type { StatusCategory } from '@tasuke/sdk';
import { PRIORITIES } from './ticket-query';
import type { PriorityName } from './ticket-query';
import { sealOf } from './seal';
import { listAvatarOf } from './agent-avatar';
import type { AgentAvatar } from '@tasuke/sdk';

/**
 * What an option of a list can wear beside its word (Word-And-Mark): the seal of a status category, the tape of a priority, the initials of a person (empty when their name gives none: a plain disc) and their image when they have one, or nobody (an empty dashed ring).
 * The seal is for statuses only, the tape for priorities only. A mark never replaces the word, and its glyph is never text of the option (`UiSelectMark`).
 */
export type SelectMark =
  | { readonly kind: 'seal'; readonly category: StatusCategory }
  | { readonly kind: 'tape'; readonly priority: PriorityName }
  | { readonly kind: 'initials'; readonly initials: string; readonly src?: string }
  | { readonly kind: 'nobody' };

const firstLetter = (word: string): string => new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word)[Symbol.iterator]().next().value?.segment ?? '';

/** The first and last initials of a name, upper case; `''` when there is no name to read them from. A word that does not start with a letter («(ex)», «—») is no part of the initials. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '').normalize('NFC').split(/\s+/u).filter((word) => /^\p{L}/u.test(word));
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return '';
  return (words.length === 1 ? firstLetter(first) : firstLetter(first) + firstLetter(last)).toLocaleUpperCase();
}

/**
 * The mark of a person; a name that is missing (nobody, or nobody known) is the empty ring. A name that gives no initials («—») is still someone: never the ring of nobody.
 * `src` is their image (ADR-0102 §2), shown over the initials, which stay for when it does not load.
 */
export function agentMark(name: string | null | undefined, src?: string): SelectMark {
  if ((name ?? '').trim() === '') return { kind: 'nobody' };
  return { kind: 'initials', initials: initialsOf(name), ...(src === undefined ? {} : { src }) };
}

/** The mark of an agent the panel knows by their record: their image at the size of a list when they have one, else their initials. */
export const personMark = (agent: { readonly id: string; readonly displayName: string; readonly avatar?: AgentAvatar | null }): SelectMark => agentMark(agent.displayName, listAvatarOf(agent));

/** The seal of a status category. A category this panel does not know yet (the API may add one) goes without: the word alone. */
export function statusMark(category: string | null | undefined): SelectMark | undefined {
  if (category == null) return undefined;
  return (sealOf(category as StatusCategory) as ReturnType<typeof sealOf> | undefined) === undefined ? undefined : { kind: 'seal', category: category as StatusCategory };
}

/** The tape of a priority. A priority this panel does not know yet goes without: the word alone. */
export function priorityMark(priority: string | null | undefined): SelectMark | undefined {
  const known = PRIORITIES.find((candidate) => candidate === priority);
  return known === undefined ? undefined : { kind: 'tape', priority: known };
}
