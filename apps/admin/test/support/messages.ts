import { readFileSync } from 'node:fs';

/** The production Spanish catalog, so a change of wording does not break the tests (playwright skill). Placeholders are filled by `message`. */
const catalog = JSON.parse(readFileSync(new URL('../../i18n/locales/es.json', import.meta.url), 'utf8')) as Record<string, unknown>;

/** Placeholders are filled by name; a message with plural forms (`one | other`) takes the form of `count`, as vue-i18n does for two forms. */
export function message(key: string, values: Record<string, string | number> = {}, count?: number): string {
  const found = key.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : undefined), catalog);
  if (typeof found !== 'string') throw new Error(`No Spanish message for ${key}`);
  const forms = found.split(' | ');
  const chosen = count === undefined || forms.length < 2 ? found : (forms[count === 1 ? 0 : 1] ?? found);
  return chosen.replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name] ?? `{${name}}`));
}
