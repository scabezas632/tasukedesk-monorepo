/**
 * One per-recipient block of a `message/delivery-status` part (RFC 3464 §2.3): the addresses without their type (`rfc822;`), the action in lower case and
 * the status code alone (`5.1.1`), `null` when absent. PERSONAL DATA: the addresses, compared in memory and never logged (golden rule 7).
 */
export interface DsnRecipient {
  readonly finalRecipient: string | null;
  readonly originalRecipient: string | null;
  readonly action: string | null;
  readonly status: string | null;
}

/** The headers of the original message a report carries (`text/rfc822-headers` or `message/rfc822`): its `Message-ID` without brackets and its `To`. */
export interface ReportedOriginal {
  readonly messageId: string | null;
  readonly to: readonly string[];
}

/** A delivery status notification (RFC 6522): the recipient blocks, and the original message when the report carries it (`null` otherwise). */
export interface DeliveryReport {
  readonly recipients: readonly DsnRecipient[];
  readonly original: ReportedOriginal | null;
}

/** Reads a delivery report from the bytes of a `multipart/report; report-type=delivery-status` e-mail. A report that cannot be read throws. */
export interface DeliveryReportParser {
  parse(raw: Uint8Array): Promise<DeliveryReport>;
}
