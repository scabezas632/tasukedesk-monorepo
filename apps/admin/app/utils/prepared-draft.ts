import type { FewNames } from '@tasuke/sdk';
import { BULLETIN_TITLE_MAX } from './bulletins';

const MAX_NAMED = 4;

/** Up to four names; of more, the first three, so what is left is never only one. A name that two of them share is said once. The same rule as the API. */
export function fewNames(all: Iterable<string>): FewNames {
  const names = [...new Set(all)];
  const shown = names.length > MAX_NAMED ? MAX_NAMED - 1 : names.length;
  return { names: names.slice(0, shown), more: names.length - shown };
}

const SPANISH = new Intl.ListFormat('es', { type: 'conjunction' });
const list = ({ names, more }: FewNames): string => SPANISH.format(more === 0 ? names : [...names, `${String(more)} más`]);
const titleOf = (few: FewNames): string => `Problemas en ${list(few)}`;

/**
 * The words that the API gives to the draft of an alert (ADR-0173 §6), for the components that a person chooses in it here. They are not words of the panel: customers read them, in
 * Spanish whatever the agent reads the panel in, as the API writes them. Without a component, they are empty.
 */
export function wordsForCustomers(componentNames: readonly string[]): { readonly title: string; readonly text: string } {
  let few = fewNames(componentNames);
  if (few.names.length === 0) return { title: '', text: '' };
  while (few.names.length > 1 && [...titleOf(few)].length > BULLETIN_TITLE_MAX) few = { names: few.names.slice(0, -1), more: few.more + 1 };
  return { title: titleOf(few), text: `Algunas personas pueden tener problemas con ${list(few)}. Estamos revisando y avisaremos aquí.` };
}
