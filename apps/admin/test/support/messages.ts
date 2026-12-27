import { readFileSync } from 'node:fs';

/** The production Spanish catalog, so a change of wording does not break the tests (playwright skill). Placeholders are filled by `message`. */
const catalog = JSON.parse(readFileSync(new URL('../../i18n/locales/es.json', import.meta.url), 'utf8')) as Record<string, unknown>;

/** Placeholders are filled by name; a message with plural forms (`one | other`, or `none | one | other`) takes the form of `count`, as vue-i18n does. */
export function message(key: string, values: Record<string, string | number> = {}, count?: number): string {
  const found = key.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : undefined), catalog);
  if (typeof found !== 'string') throw new Error(`No Spanish message for ${key}`);
  const forms = found.split(' | ');
  const form = forms.length === 2 ? Number(count !== 1) : Math.min(count ?? 0, forms.length - 1);
  const chosen = count === undefined ? found : (forms[form] ?? found);
  return chosen.replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name] ?? `{${name}}`));
}
