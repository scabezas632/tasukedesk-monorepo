import { characterCount } from '../../shared/kernel/text.js';

const SPANISH = new Intl.ListFormat('es', { type: 'conjunction' });
/** Up to these are named; of more, the first three, and the rest are counted: nobody reads a longer title. */
const MAX_NAMED = 4;

const list = (names: readonly string[], shown: number): string => SPANISH.format(shown === names.length ? names : [...names.slice(0, shown), `${names.length - shown} más`]);

/**
 * The title and the first message of the draft of an alert (ADR-0173 §6): prudent, and made only of the names of the components. Nothing a tool said goes in them, not even the
 * name of a service. They are in Spanish because an organization has no language of its own, and a person reads them before any customer does. Without a component, they are empty.
 */
export function wordsForCustomers(componentNames: readonly string[], maxTitle: number): { readonly title: string; readonly text: string } {
  const names = [...new Set(componentNames)];
  if (names.length === 0) return { title: '', text: '' };
  const title = (shown: number): string => `Problemas en ${list(names, shown)}`;
  let shown = names.length > MAX_NAMED ? MAX_NAMED - 1 : names.length;
  while (shown > 1 && characterCount(title(shown)) > maxTitle) shown -= 1;
  return { title: title(shown), text: `Algunas personas pueden tener problemas con ${list(names, shown)}. Estamos revisando y avisaremos aquí.` };
}
