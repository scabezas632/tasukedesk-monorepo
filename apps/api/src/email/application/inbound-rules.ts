import { plusTagOf, withoutPlusTag } from '../domain/email-address.js';
import type { ParsedEmail } from './ports/inbound-email-parser.js';

/** Why an e-mail is ignored (ADR-0024 §1, ADR-0048 §5): never stored, a log line and its reason only. */
export type IgnoreReason = 'AUTO_SUBMITTED' | 'PRECEDENCE_BULK' | 'DELIVERY_STATUS' | 'SPAM_VERDICT' | 'OWN_MAILBOX' | 'NO_SENDER' | 'UNREADABLE';

/**
 * ADR-0024 §1: automatic mail, bulk mail, delivery reports and the provider's spam verdict. A message without `Auto-Submitted` is human. The spam verdict
 * comes first; a delivery report comes before `Auto-Submitted`, which a DSN may carry (ADR-0061 §2): the caller reads it before ignoring it.
 */
export function ignoreReasonOf(email: ParsedEmail, provider: { readonly spam: boolean }): IgnoreReason | undefined {
  if (provider.spam) return 'SPAM_VERDICT';
  if (email.deliveryReport) return 'DELIVERY_STATUS';
  if (email.autoSubmitted !== null && email.autoSubmitted.trim().toLowerCase() !== 'no') return 'AUTO_SUBMITTED';
  if (email.precedence !== null && ['bulk', 'list', 'junk'].includes(email.precedence.trim().toLowerCase())) return 'PRECEDENCE_BULK';
  return undefined;
}

/** Second-level labels under which a country code keeps the registrations (`shop.co.uk`, `empresa.com.ar`): an approximation of the public suffix list. */
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gob', 'gov', 'edu', 'ac', 'mil', 'nom', 'or', 'ne', 'go']);

/**
 * The organizational domain of a name (DMARC relaxed alignment, RFC 7489 §3.2): the registered domain. Without a public suffix list it is the last two
 * labels, or three when the second-level label is a generic one under a two-letter country code (`co.uk`, `com.ar`).
 */
export function organizationalDomain(domain: string): string {
  const labels = domain.trim().toLowerCase().replace(/\.$/, '').split('.');
  const tld = labels[labels.length - 1] ?? '';
  const second = labels[labels.length - 2] ?? '';
  const keep = tld.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

const domainOf = (value: string): string => value.slice(value.lastIndexOf('@') + 1).replace(/[>;\s].*$/, '').toLowerCase();

/**
 * ADR-0048 §4: the sender passed SPF or DKIM ALIGNED with the domain of `From` (relaxed, as DMARC), by the `Authentication-Results` that Google's receiving
 * server added: the FIRST header (the most recent) whose authentication server is `mx.google.com`. Headers of anybody else, and Google headers below the
 * first one, are ignored: anybody can write those.
 */
export function senderAuthenticated(authenticationResults: readonly string[], fromAddress: string): boolean {
  const google = authenticationResults.find((header) => /^\s*mx\.google\.com\s*;/i.test(header));
  if (google === undefined) return false;
  const from = organizationalDomain(domainOf(fromAddress));
  const results = google.replace(/\r?\n\s+/g, ' ').split(';').slice(1);
  return results.some((result) => {
    const method = /^\s*(spf|dkim)\s*=\s*pass\b/i.exec(result);
    if (method === null) return false;
    const field = method[1]?.toLowerCase() === 'dkim' ? /\bheader\.(?:d|i)\s*=\s*([^\s;]+)/i.exec(result) : /\bsmtp\.mailfrom\s*=\s*([^\s;]+)/i.exec(result);
    const value = field?.[1];
    if (value === undefined) return false;
    const domain = value.includes('@') ? domainOf(value) : value.toLowerCase();
    return domain !== '' && organizationalDomain(domain) === from;
  });
}

/** The mailboxes of the organization as the router sees them: whose they are and every address they receive as. */
export interface MailboxRoute {
  readonly mailboxId: string;
  readonly productId: string | null;
  readonly addresses: readonly string[];
}

/**
 * ADR-0048 §3: the recipients (`To`, `Cc`, subaddresses ignored) decide the product. Mailboxes of one product: that product. Of several: triage (`null`). None
 * (a blind copy, a forward, a group): the mailbox it arrived in. Only the default mailbox: triage (it never names a product).
 */
export function routeOf(recipients: readonly string[], mailboxes: readonly MailboxRoute[], arrivedIn: string): string | null {
  const named = new Set(recipients.map((recipient) => withoutPlusTag(recipient)).filter((address): address is string => address !== undefined));
  const products = new Set(mailboxes.filter((mailbox) => mailbox.productId !== null && mailbox.addresses.some((address) => named.has(address))).map((mailbox) => mailbox.productId as string));
  if (products.size === 1) return [...products][0] ?? null;
  if (products.size > 1) return null;
  if (mailboxes.some((mailbox) => mailbox.addresses.some((address) => named.has(address)))) return null; // only the default mailbox was named
  return mailboxes.find((mailbox) => mailbox.mailboxId === arrivedIn)?.productId ?? null;
}

const TICKET_NUMBER = /^([A-Za-z]{2,5}-[1-9]\d{0,14})$/;
/** Our `Message-ID`: `<IBU-1042.<random>@<domain of the mailbox>>` (ADR-0048 §8). */
const OUR_MESSAGE_ID = /^([A-Za-z]{2,5}-[1-9]\d{0,14})\.[A-Za-z0-9-]+@(.+)$/;

/** The ticket numbers in our `Message-ID`s among `references`, only those at a domain of the organization's mailboxes (anybody can write another one). */
export function numbersInReferences(references: readonly string[], mailboxDomains: readonly string[]): string[] {
  const domains = new Set(mailboxDomains.map((domain) => domain.toLowerCase()));
  return [...new Set(references.flatMap((reference) => {
    const match = OUR_MESSAGE_ID.exec(reference);
    return match !== null && domains.has((match[2] ?? '').toLowerCase()) ? [(match[1] ?? '').toUpperCase()] : [];
  }))];
}

/** The ticket numbers of the subaddresses of the organization's mailboxes the e-mail was sent to (`soporte+IBU-1042@…`, ADR-0048 §8). */
export function plusNumbersOf(recipients: readonly string[], mailboxAddresses: readonly string[]): string[] {
  const mailboxes = new Set(mailboxAddresses);
  return [...new Set(recipients.flatMap((recipient) => {
    const base = withoutPlusTag(recipient);
    const tag = plusTagOf(recipient);
    return base !== undefined && tag !== undefined && mailboxes.has(base) && TICKET_NUMBER.test(tag) ? [tag.toUpperCase()] : [];
  }))];
}

const REPLY_PREFIX = /^\s*(?:(?:re|fwd?|fw|rv|res|enc|aw|wg|tr|sv|vs)\s*(?:\[\d+\])?\s*:\s*|\[[A-Za-z]{2,5}-\d+\]\s*)+/i;

/** The subject of the ticket (ADR-0048 §6): without `Re:`/`Fwd:` prefixes (in the common languages) and without a ticket number in brackets; `null` when nothing is left. */
export function cleanEmailSubject(raw: string | null): string | null {
  if (raw === null) return null;
  const subject = raw.replace(REPLY_PREFIX, '').trim();
  return subject === '' ? null : subject;
}

/** ADR-0034 §4: the longest body a message keeps. */
export const MAX_BODY = 20_000;
/** What a cut body ends with: the text before it is the first characters of the e-mail's. */
export const TRUNCATION_MARK = '\n\n[…]';
const graphemes = new Intl.Segmenter('es', { granularity: 'grapheme' });

/** ADR-0048 §6: a body over 20,000 characters is cut there (never inside a character) with a mark; the caller keeps the whole text as a derived file. */
export function truncatedBody(text: string): { readonly body: string; readonly truncated: boolean } {
  if (text.length <= MAX_BODY) return { body: text, truncated: false };
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > MAX_BODY - TRUNCATION_MARK.length) break;
    kept += segment;
  }
  return { body: `${kept}${TRUNCATION_MARK}`, truncated: true };
}
