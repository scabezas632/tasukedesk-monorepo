import { en, es } from './messages.js';
import type { Locale, MessageKey } from './messages.js';

const catalogs: Record<Locale, object> = { es, en };

/** The text of `key` in `locale`, with `{name}` placeholders filled. A placeholder without a value stays visible. */
export function translate(locale: Locale, key: MessageKey, params: Readonly<Record<string, string>> = {}): string {
  let node: unknown = catalogs[locale];
  for (const part of key.split('.')) node = (node as Record<string, unknown>)[part];
  const text = typeof node === 'string' ? node : key;
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => params[name] ?? placeholder);
}

/** The language of the widget from a `lang` attribute: English when it says so, Spanish (the default) otherwise. */
export function resolveLocale(lang: string | null | undefined): Locale {
  return /^en(?:-|$)/i.test(lang ?? '') ? 'en' : 'es';
}
