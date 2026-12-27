import { characterCount } from '../../shared/kernel/text.js';
import { fewNames } from './few-names.js';
import type { FewNames } from './few-names.js';

const SPANISH = new Intl.ListFormat('es', { type: 'conjunction' });
const list = ({ names, more }: FewNames): string => SPANISH.format(more === 0 ? names : [...names, `${more} más`]);
const titleOf = (few: FewNames): string => `Problemas en ${list(few)}`;

/**
 * The title and the first message of the draft of an alert (ADR-0173 §6): prudent, and made only of the names of the components. Nothing a tool said goes in them, not even the
 * name of a service. They are in Spanish because an organization has no language of its own, and a person reads them before any customer does. Without a component, they are empty.
 * The panel makes the same ones for the components a person chooses in that draft (`apps/admin/app/utils/prepared-draft.ts`): change both.
 */
export function wordsForCustomers(componentNames: readonly string[], maxTitle: number): { readonly title: string; readonly text: string } {
  let few = fewNames(componentNames);
  if (few.names.length === 0) return { title: '', text: '' };
  while (few.names.length > 1 && characterCount(titleOf(few)) > maxTitle) few = { names: few.names.slice(0, -1), more: few.more + 1 };
  return { title: titleOf(few), text: `Algunas personas pueden tener problemas con ${list(few)}. Estamos revisando y avisaremos aquí.` };
}
