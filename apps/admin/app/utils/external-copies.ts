import type { ExpiredCopies } from '@tasuke/sdk';
import type { Destination, ErasureRun } from './privacy-requests';

/** ADR-0191 §7: what the panel says of what is copied outside Tasuke Desk, of a request and of the tickets whose period was over. */
type Translate = (key: string, named: Record<string, unknown>, plural?: number) => string;
export type ExternalErasure = ErasureRun['external'][number];
export type ExternalCopy = ExternalErasure['copies'][number];
/** The copies of expired tickets that stopped in one destination for one reason. */
export type StoppedGroup = ExpiredCopies['items'][number];
/** Where a copy is, without how far it got. */
export type PlacedCopy = Omit<StoppedGroup['copies'][number], 'id'>;
/** `ids`: the ones on screen. Whoever says that they erased them says it of those, never of the ones they did not see. */
export type ExpiredCopiesAction = Pick<StoppedGroup, 'destination' | 'reason'> & ({ readonly kind: 'retry' } | { readonly kind: 'erased'; readonly ids: readonly string[] });
export type CopyReason = ExternalCopy['reason'];

/** The same as the API: what nobody knows how to find, or belongs to somebody else, is never tried again. */
const TRIED_AGAIN: ReadonlySet<CopyReason> = new Set<CopyReason>(['PEOPLE_WROTE', 'DISCONNECTED', 'NOT_ALLOWED', 'FAILED']);
export const isTriedAgain = (reason: CopyReason): boolean => TRIED_AGAIN.has(reason);

export const reasonWords = (reason: CopyReason, destination: Destination, t: Translate): string =>
  t(`privacy.external.reasons.${reason ?? 'SAID'}`, { destination: t(`privacy.external.destinations.${destination}`, {}) });

/** The direct messages of Slack are in no channel, and nothing links to them. */
export function placeWords({ ticketNumber: ticket, place, url }: PlacedCopy, destination: Destination, t: Translate): string {
  if (place !== null) return t('privacy.external.place', { ticket, place });
  return destination === 'SLACK' && url === null ? t('privacy.external.directMessages', { ticket }) : ticket;
}

/** The ones that are for a person, together by the reason, in the order they come. */
export function byHand(copies: readonly ExternalCopy[]): ReadonlyArray<{ readonly reason: CopyReason; readonly copies: readonly ExternalCopy[] }> {
  const ones = copies.filter(({ state }) => state === 'BY_HAND');
  return [...new Set(ones.map(({ reason }) => reason))].map((reason) => ({ reason, copies: ones.filter((copy) => copy.reason === reason) }));
}
