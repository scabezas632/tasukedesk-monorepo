import type { Option } from '../../../shared/kernel/result.js';
import type { RecordReplyDeliveryReportCommand, RecordReplyDeliveryReportOutcome } from '../../../ticketing/application/record-reply-delivery-report.js';
import type { SentMail } from './mailbox.js';

export type { RecordReplyDeliveryReportCommand, RecordReplyDeliveryReportOutcome };

/** What ticketing answered: what the report did to the reply, or the code of why it could not take it (a conflict that outlived its retries). */
export type ReplyDeliveryReportAnswer = { readonly kind: 'RECORDED'; readonly outcome: RecordReplyDeliveryReportOutcome } | { readonly kind: 'REFUSED'; readonly code: string };

/** The way a delivery report reaches ticketing (ADR-0061 §4): `RecordReplyDeliveryReport`, never `ReceiveEmail` (golden rule 1). */
export interface ReplyDeliveryReports {
  record(command: RecordReplyDeliveryReportCommand): Promise<ReplyDeliveryReportAnswer>;
}

/** One send of one reply, as our `Message-ID` or the ledger names it (ADR-0061 §3). */
export interface ReplySend {
  readonly deliveryId: string;
  readonly sendNumber: number;
}

/** The sends of the e-mail channel, read for a report (ADR-0061 §2): by the `Message-ID` the provider kept, and what one send left in the mailbox. */
export interface SentReplyLookup {
  sendOf(messageIdHeader: string): Promise<Option<ReplySend>>;
  find(deliveryId: string, sendNumber: number): Promise<Option<SentMail>>;
}
