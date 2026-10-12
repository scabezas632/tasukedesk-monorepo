/** An address of a header, as written: the address and the display name (`null` when none). PERSONAL DATA. */
export interface ParsedAddress {
  readonly address: string;
  readonly name: string | null;
}

/**
 * An inbound e-mail read from its bytes (RFC 5322, MIME), what the e-mail adapter decides on (ADR-0024, ADR-0048 §3-6). PERSONAL DATA: the addresses, the
 * subject, the text and the files. `Message-ID`s are without their angle brackets.
 */
export interface ParsedEmail {
  readonly messageId: string | null;
  readonly inReplyTo: readonly string[];
  readonly references: readonly string[];
  readonly from: ParsedAddress | null;
  readonly to: readonly ParsedAddress[];
  readonly cc: readonly ParsedAddress[];
  readonly subject: string | null;
  /** The `Auto-Submitted` header (RFC 3834), `null` without one. */
  readonly autoSubmitted: string | null;
  readonly precedence: string | null;
  /** A delivery status notification: `multipart/report` with `report-type=delivery-status`. */
  readonly deliveryReport: boolean;
  /** The `Authentication-Results` headers, in header order: the first is the most recent, the one the receiving server added. */
  readonly authenticationResults: readonly string[];
  /** The body as text: the `text/plain` part, else the HTML turned into sanitized text (no scripts, styles, images, hidden elements; links as text and URL). */
  readonly text: string;
  /** The original HTML, when there was one: kept for the agents as a derived file (ADR-0048 §6). */
  readonly html: string | null;
  /** Where the quoted history of the previous message starts in `text`, or `null` when there is none. */
  readonly quoteStart: number | null;
  /** The files, inline images (`cid:`) included. */
  readonly attachments: ReadonlyArray<{ readonly filename: string; readonly content: Uint8Array }>;
}

/** Reads an e-mail from its bytes. A message that cannot be read at all throws: it is a fault of that message, which the caller logs by id and skips. */
export interface InboundEmailParser {
  parse(raw: Uint8Array): Promise<ParsedEmail>;
}
