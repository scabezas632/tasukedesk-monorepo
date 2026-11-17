import type { Mailbox } from '@tasuke/sdk';

/** A product the screen can name. */
export interface MailboxProduct {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  /** ADR-0115 §4: an inactive product keeps naming its mailboxes but is not offered for a new one. Absent: taken as active. */
  readonly active?: boolean;
}

export interface MailboxRow {
  readonly id: string;
  readonly mailbox: Mailbox;
  /** «iBuilder (IBU)»; `undefined` for the default mailbox, or a product the agent cannot name. */
  readonly productLabel: string | undefined;
  readonly isDefault: boolean;
  /** What the main button of the row does. */
  readonly action: 'connect' | 'reconnect' | 'disconnect';
  /** `revoked`: Google revoked the grant (a password change): intake is paused and replies wait until somebody connects again (ADR-0048 §2). */
  readonly warning: 'revoked' | undefined;
}

/** The mailboxes as the screen shows them: the product named, what to do next and what to warn about. The API decides every action. */
export function mailboxRows(mailboxes: readonly Mailbox[], products: readonly MailboxProduct[]): MailboxRow[] {
  return mailboxes.map((mailbox) => {
    const product = products.find((candidate) => candidate.id === mailbox.productId);
    return {
      id: mailbox.id,
      mailbox,
      productLabel: product === undefined ? undefined : `${product.name} (${product.prefix})`,
      isDefault: mailbox.isDefault,
      action: mailbox.status === 'CONNECTED' ? 'disconnect' : mailbox.status === 'DISCONNECTED' ? 'reconnect' : 'connect',
      warning: mailbox.status === 'DISCONNECTED' && mailbox.disconnectReason === 'REVOKED' ? 'revoked' : undefined,
    };
  });
}

/** The aliases an administrator typed, one per line or comma separated: trimmed, lower case, without blanks or repeats. The API judges each one. */
export function aliasesOf(text: string): string[] {
  const aliases: string[] = [];
  for (const part of text.split(/[\n,]/)) {
    const alias = part.trim().toLowerCase();
    if (alias !== '' && !aliases.includes(alias)) aliases.push(alias);
  }
  return aliases;
}

interface PathStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const RETURN_KEY = 'tasuke.mailbox-connect.return';
const DEFAULT_RETURN = '/platform/mailboxes';
const isPanelPath = (path: string): boolean => path.startsWith('/') && !path.startsWith('//') && !path.includes('\\');

/** Where Google's return should take the agent back to (the screen that started the connection), kept in the tab only. */
export function connectReturnPath(store: PathStore, path: string): void {
  try {
    if (isPanelPath(path)) store.setItem(RETURN_KEY, path);
    else store.removeItem(RETURN_KEY);
  } catch {
    // No storage (a private window): the default screen will do.
  }
}

/** The screen that started the connection, once; the mailboxes screen of the organization when it is not known. Never another site. */
export function takeConnectReturnPath(store: PathStore): string {
  try {
    const path = store.getItem(RETURN_KEY);
    store.removeItem(RETURN_KEY);
    return path !== null && isPanelPath(path) ? path : DEFAULT_RETURN;
  } catch {
    return DEFAULT_RETURN;
  }
}

/** What Google sent back to the callback page (ADR-0048 §2): a code to complete the connection with, or why there is none, as a problem code the panel says. */
export type CallbackAnswer = { readonly kind: 'SUBMIT'; readonly state: string; readonly code: string } | { readonly kind: 'FAILED'; readonly code: string };

/** Google's errors the panel tells apart: the person cancelled, or the organization does not trust the app (Workspace Admin console). */
const GOOGLE_ERRORS: Readonly<Record<string, string>> = { access_denied: 'MAILBOX_CONSENT_DENIED', admin_policy_enforced: 'MAILBOX_CONSENT_BLOCKED' };

export function callbackAnswerOf(query: Readonly<Record<string, unknown>>): CallbackAnswer {
  const error = query['error'];
  if (error !== undefined) return { kind: 'FAILED', code: (typeof error === 'string' ? GOOGLE_ERRORS[error] : undefined) ?? 'MAILBOX_CONNECTION_FAILED' };
  const [state, code] = [query['state'], query['code']];
  if (typeof state !== 'string' || typeof code !== 'string' || state === '' || code === '') return { kind: 'FAILED', code: 'MAILBOX_CONNECTION_FAILED' };
  return { kind: 'SUBMIT', state, code };
}
