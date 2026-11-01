import type { Locale } from '../i18n/messages.js';

const TAGS: Record<Locale, string> = { es: 'es-ES', en: 'en-US' };
const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/** The size of a file as the panel writes it: `1,2 MB`, `830 KB`, `12 B` (one decimal under ten, none above). */
export function formatBytes(bytes: number, locale: Locale): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${new Intl.NumberFormat(TAGS[locale], { maximumFractionDigits: digits }).format(value)} ${UNITS[unit]}`;
}
