import type { RecordReplyDeliveryReportCommand } from '../../ticketing/application/record-reply-delivery-report.js';
import type { DsnRecipient } from './ports/delivery-report.parser.js';
import type { ReplySend } from './ports/reply-delivery-reports.js';

type BouncedCommand = Extract<RecordReplyDeliveryReportCommand, { readonly outcome: 'BOUNCED' }>;
export type BounceCode = BouncedCommand['bounceCode'];

/** What one recipient block says of the delivery (ADR-0061 §1): a bounce with its code, or a delay. */
export type DeliveryVerdict = { readonly outcome: 'BOUNCED'; readonly bounceCode: BounceCode } | { readonly outcome: 'DELAYED' };

/** ADR-0061 §6, from the class and subject of the status (RFC 3463): never the text of the report. */
function bounceCodeOf(status: string | null): BounceCode {
  if (status === null || !status.startsWith('5.')) return 'OTHER';
  if (status.startsWith('5.1.')) return 'UNKNOWN_RECIPIENT';
  if (status === '5.2.2') return 'MAILBOX_FULL';
  if (status.startsWith('5.2.')) return 'MAILBOX_UNAVAILABLE';
  if (status.startsWith('5.7.')) return 'REJECTED';
  return 'OTHER';
}

/** ADR-0061 §1, in this order: `failed` or a class 5 status is a bounce; `delayed` or a class 4 status is a delay; anything else has no effect. */
export function verdictOf(block: Pick<DsnRecipient, 'action' | 'status'>): DeliveryVerdict | undefined {
  const action = block.action?.toLowerCase() ?? null;
  if (action === 'failed' || block.status?.startsWith('5.') === true) return { outcome: 'BOUNCED', bounceCode: bounceCodeOf(block.status) };
  if (action === 'delayed' || block.status?.startsWith('4.') === true) return { outcome: 'DELAYED' };
  return undefined;
}

/**
 * ADR-0061 §1 (D8): the block of the reply's `To` decides; a report where only another recipient (a copy) failed or was delayed answers that block with
 * `recipientMatchesTo: false`, so ticketing counts it and changes nothing. `undefined` when no block has an effect. Addresses compare without case.
 */
export function reportForReply(recipients: readonly DsnRecipient[], to: readonly string[]): { readonly verdict: DeliveryVerdict; readonly recipientMatchesTo: boolean } | undefined {
  const primary = new Set(to.map((address) => address.trim().toLowerCase()));
  const isTo = (block: DsnRecipient): boolean => [block.finalRecipient, block.originalRecipient].some((address) => address !== null && primary.has(address.trim().toLowerCase()));
  const effective = recipients.flatMap((block) => {
    const verdict = verdictOf(block);
    return verdict === undefined ? [] : [{ verdict, recipientMatchesTo: isTo(block) }];
  });
  return effective.find((each) => each.recipientMatchesTo) ?? effective[0];
}

/** Our `Message-ID` of a send (`replyMessageIdOf`, ADR-0048 §8, ADR-0061 §3): `NUMBER.<32 hex>@domain`, or `NUMBER.<32 hex>-<n>@domain` from send 2 on. */
const REPLY_MESSAGE_ID = /^[A-Za-z]{2,5}-[1-9]\d{0,14}\.([0-9a-fA-F]{32})(?:-([1-9]\d{0,5}))?@(.+)$/;

/**
 * ADR-0061 §2: the reply and send our `Message-ID` names, only at a domain of the organization's mailboxes (anybody can write another one). A system
 * notice's id has the same shape but is no reply's: ticketing answers it as an unknown reply.
 */
export function replySendOf(messageId: string, mailboxDomains: readonly string[]): ReplySend | undefined {
  const match = REPLY_MESSAGE_ID.exec(messageId);
  const hex = match?.[1]?.toLowerCase();
  if (match === null || hex === undefined || !mailboxDomains.some((domain) => domain.toLowerCase() === (match[3] ?? '').toLowerCase())) return undefined;
  const deliveryId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { deliveryId, sendNumber: match[2] === undefined ? 1 : Number(match[2]) };
}
