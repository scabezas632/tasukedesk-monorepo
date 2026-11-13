import type { TicketDependency } from '@tasuke/sdk';

/**
 * ADR-0110 §5: the conversations of a ticket as tabs of its activity: «Cliente» (the customer's, with the reply and note composers) and one per request to another product, named by
 * the dependent ticket's id. The selected tab lives in the address hash, so a reload or the way back keeps it: `#internal-request-<ticketId>`. The hash of the notices
 * (`#internal-requests`, which names only the origin ticket) still works: it opens the request that waits on this side, else the one that moved last.
 */
export const CUSTOMER_TAB = 'customer';
export const NOTICE_HASH = '#internal-requests';
const REQUEST_HASH = '#internal-request-';

type Tabbed = Pick<TicketDependency, 'ticketId' | 'statusCategory' | 'discarded' | 'openedAt' | 'resolvedAt' | 'messages'>;

export const requestHash = (ticketId: string): string => `${REQUEST_HASH}${encodeURIComponent(ticketId)}`;

/** The dependent ticket waits on the requester (the interlocutor of this ticket): its tab and its chip say «Espera». */
export const waitsOnThisSide = (dependency: Pick<TicketDependency, 'statusCategory' | 'discarded'>): boolean => dependency.statusCategory === 'WAITING_CUSTOMER' && !dependency.discarded;

/** When a request last moved: its latest message, its resolution or its opening. ISO instants of one format compare as text. */
const lastMove = (dependency: Tabbed): string =>
  [dependency.openedAt, dependency.resolvedAt ?? '', ...dependency.messages.map((message) => message.createdAt)].reduce((latest, at) => (at > latest ? at : latest), '');

/** The request a notice opens: the first that waits on this side, else the one that moved last. */
export function noticeRequest(items: readonly Tabbed[]): string | undefined {
  const waiting = items.find(waitsOnThisSide);
  if (waiting !== undefined) return waiting.ticketId;
  return items.reduce<Tabbed | undefined>((latest, item) => (latest === undefined || lastMove(item) > lastMove(latest) ? item : latest), undefined)?.ticketId;
}

const isConversationHash = (hash: string): boolean => hash === NOTICE_HASH || hash.startsWith(REQUEST_HASH);

const decoded = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
};

/** The tab an address selects: the request its hash names while the ticket has it, the notice's choice, or the customer. */
export function tabOfHash(hash: string, items: readonly Tabbed[]): string {
  if (hash === NOTICE_HASH) return noticeRequest(items) ?? CUSTOMER_TAB;
  if (!hash.startsWith(REQUEST_HASH)) return CUSTOMER_TAB;
  const id = decoded(hash.slice(REQUEST_HASH.length));
  return items.some((item) => item.ticketId === id) ? (id as string) : CUSTOMER_TAB;
}

/** The hash a selected tab writes: the request's, or for the customer none, keeping a hash that is not about the conversations (`#escalations`). */
export const hashOfTab = (tab: string, current: string): string => (tab !== CUSTOMER_TAB ? requestHash(tab) : isConversationHash(current) ? '' : current);
