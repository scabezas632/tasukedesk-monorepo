import type { Company } from '@tasuke/sdk';
import { characterCount } from './product-config';

export const MAX_COMPANY_NAME_LENGTH = 200;
export const MAX_DOMAIN_LENGTH = 512;

type Cleaned = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'TOO_LONG' };

function bounded(text: string, max: number): Cleaned {
  const value = text.trim();
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return value.length > max ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/** The name of a company as typed: trimmed and in NFC, as the API keeps it, 1 to 200 characters (code points, as the API counts them). */
export function cleanCompanyName(text: string): Cleaned {
  const value = text.trim().normalize('NFC');
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return characterCount(value) > MAX_COMPANY_NAME_LENGTH ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/** The domain as typed: trimmed, 1 to 512 characters. Whether it is a domain the registry can take (not a free e-mail provider, not already someone else's) is the API's to say. */
export const cleanDomain = (text: string): Cleaned => bounded(text, MAX_DOMAIN_LENGTH);

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The companies by name, ignoring case and accents; the given list is not changed. */
export const sortedCompanies = (companies: readonly Company[]): Company[] => [...companies].sort((a, b) => plain(a.name).localeCompare(plain(b.name)));

/** The companies whose name or any domain contains what was typed (case and accents ignored), by name. */
export function searchCompanies(companies: readonly Company[], query: string): Company[] {
  const needle = plain(query.trim());
  const sorted = sortedCompanies(companies);
  return needle === '' ? sorted : sorted.filter((entry) => plain(entry.name).includes(needle) || entry.domains.some((domain) => plain(domain).includes(needle)));
}
