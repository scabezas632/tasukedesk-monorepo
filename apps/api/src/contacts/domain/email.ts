import { normalizeDomain } from './company-domain.js';

const MAX_ADDRESS = 254;
const MAX_LOCAL_PART = 64;
const LOCAL_PART = /^[^\s@\p{Cc}]+$/u;

/**
 * The one form an e-mail address is stored and matched in (docs/03, step 2 of the chain): trimmed, the domain lower case
 * ASCII (punycode for an internationalized name) and the local part lower case, in NFC. A plus tag is part of the address
 * and stays: folding `jane+billing` into `jane` would merge two mailboxes the provider may keep apart. `undefined` for
 * anything that is not a single plain address (a display name around it, two `@`, a host that is not a DNS name).
 * Personal data: it only reaches the aggregate and its document, never an event, a log line or a span.
 */
export function normalizeEmail(raw: string): string | undefined {
  const typed = raw.trim();
  const at = typed.indexOf('@');
  if (at <= 0 || at !== typed.lastIndexOf('@')) return undefined;
  const local = typed.slice(0, at).normalize('NFC').toLowerCase();
  const domain = normalizeDomain(typed.slice(at + 1));
  if (domain === undefined || local.length > MAX_LOCAL_PART || !LOCAL_PART.test(local)) return undefined;
  const address = `${local}@${domain}`;
  return address.length <= MAX_ADDRESS ? address : undefined;
}

/** The normalized domain of an address, or `undefined` when it is not one. */
export function emailDomainOf(address: string): string | undefined {
  return normalizeEmail(address)?.split('@')[1];
}
