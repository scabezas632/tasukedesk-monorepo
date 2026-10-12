const MAX_ADDRESS = 254;
const MAX_LOCAL_PART = 64;
const LOCAL_PART = /^[^\s@\p{Cc}<>(),;:"[\]\\]+$/u;
/** Lower case ASCII labels, at least two, a top level domain of letters or punycode: never an IP address nor a bare host name. */
const DNS_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** The host of `raw` with the platform's IDNA mapping (case folding, punycode), or `undefined` when it is not a plain DNS name. */
function domainOf(raw: string): string | undefined {
  if (raw === '' || /[\s/?#@:[\]\\]/.test(raw)) return undefined;
  let host: string;
  try {
    host = new URL(`http://${raw}`).hostname;
  } catch {
    return undefined;
  }
  return DNS_NAME.test(host) ? host : undefined;
}

/** `local@domain` lower case, the domain in ASCII, or `undefined` when `raw` is not a single plain address. */
function normalized(raw: string): string | undefined {
  const typed = raw.trim();
  const at = typed.indexOf('@');
  if (at <= 0 || at !== typed.lastIndexOf('@')) return undefined;
  const local = typed.slice(0, at).normalize('NFC').toLowerCase();
  const domain = domainOf(typed.slice(at + 1));
  if (domain === undefined || local.length > MAX_LOCAL_PART || !LOCAL_PART.test(local)) return undefined;
  const address = `${local}@${domain}`;
  return address.length <= MAX_ADDRESS ? address : undefined;
}

/**
 * The one form a support mailbox address (or an alias of it) is kept and compared in (ADR-0048 §3): trimmed, lower case, the domain in ASCII. A subaddress
 * (`soporte+x@…`) is not a mailbox: it is the mailbox `soporte@…` with a tag, so it is refused here. Configuration, not personal data.
 */
export function mailboxAddressOf(raw: string): string | undefined {
  const address = normalized(raw);
  return address === undefined || address.split('@')[0]?.includes('+') ? undefined : address;
}

/** A recipient in the form it is compared with the mailboxes (ADR-0048 §3: the subaddress is ignored), or `undefined` when it is not an address. */
export function withoutPlusTag(raw: string): string | undefined {
  const address = normalized(raw);
  if (address === undefined) return undefined;
  const [local = '', domain = ''] = address.split('@');
  const plus = local.indexOf('+');
  return plus < 0 ? address : plus === 0 ? undefined : `${local.slice(0, plus)}@${domain}`;
}

/** The tag of a subaddress as it was written (`IBU-1042` of `soporte+IBU-1042@…`), or `undefined` when there is none. */
export function plusTagOf(raw: string): string | undefined {
  const typed = raw.trim();
  const at = typed.lastIndexOf('@');
  if (at <= 0) return undefined;
  const local = typed.slice(0, at);
  const plus = local.indexOf('+');
  if (plus <= 0) return undefined;
  const tag = local.slice(plus + 1);
  return tag === '' ? undefined : tag;
}

/** The domain of a normalized address. */
export const domainOfAddress = (address: string): string => address.slice(address.lastIndexOf('@') + 1);
