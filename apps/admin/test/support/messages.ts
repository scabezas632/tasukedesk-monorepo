import { readFileSync } from 'node:fs';

/** The production Spanish catalog, so a change of wording does not break the tests (playwright skill). Placeholders are filled by `message`. */
const catalog = JSON.parse(readFileSync(new URL('../../i18n/locales/es.json', import.meta.url), 'utf8')) as Record<string, unknown>;

export function message(key: string, values: Record<string, string> = {}): string {
  const found = key.split('.').reduce<unknown>((node, part) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : undefined), catalog);
  if (typeof found !== 'string') throw new Error(`No Spanish message for ${key}`);
  return found.replace(/\{(\w+)\}/g, (_match, name: string) => values[name] ?? `{${name}}`);
}
