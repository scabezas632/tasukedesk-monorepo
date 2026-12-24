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
  /**
   * The body as text: the `text/plain` part, else the HTML turned into sanitized text (no scripts, styles, images, hidden elements; links as text and URL).
   * ADR-0137 §1: the text of the HTML when it has a data table, whatever the `text/plain` part says.
   */
  readonly text: string;
  /** The original HTML, when there was one: kept for the agents as a derived file (ADR-0048 §6). */
  readonly html: string | null;
  /** Where the quoted history of the previous message starts in `text`, or `null` when there is none. */
  readonly quoteStart: number | null;
  /** The files, inline images (`cid:`) included. */
  readonly attachments: readonly ParsedAttachment[];
  /** Where the customer's signature starts in `text` (ADR-0073 §2), strictly before `quoteStart`; `null` when none was found. */
  readonly signatureStart: number | null;
  /** Which signal found the signature: the HTML marks, the `--`/«Enviado desde…» delimiter or the closing-block heuristic; `null` without one. */
  readonly signatureSource: SignatureSource | null;
  /** The `[image: X]` markers of `text` that stand for a stored inline (`cid:`) image, in text order (ADR-0073 §1). */
  readonly inlineImages: readonly InlineImageMarker[];
  /** ADR-0108 §4: the links of `text` whose text/plain `text <url>` agrees with an `<a href>` of the HTML, in text order. */
  readonly links: readonly LinkMarker[];
  /** ADR-0137 §5: where the data tables of `text` stand (aligned columns, as the HTML's table is written), in text order; none for a body that did not come from an HTML with a data table. */
  readonly tables: readonly TableMarker[];
  /**
   * ADR-0167 §1: the messages `text` quotes, in its order (the newest first): they cover it from the first one to its end. Empty when it quotes none, or when they
   * cannot be told apart. The history of a reply starts at `quoteStart`; what a forward brings does not move it.
   */
  readonly quotedMessages: readonly QuotedMessageMarker[];
  /** ADR-0167 §2: the e-mail forwards those messages, so they are what it says and not the history of a reply. False without any. */
  readonly forwardsQuoted: boolean;
  /** How many repeated links and phones and remote-image markers the cleaning removed (ADR-0073 §5: counters only, never the text). */
  readonly cleaning: { readonly links: number; readonly phones: number; readonly images: number };
}

/** A file of the e-mail. `contentId` without angle brackets (`null` without one); `inline` when the HTML shows it through a `cid:` reference, or the text through a `[cid:X]` marker (ADR-0166 §3). */
export interface ParsedAttachment {
  readonly filename: string;
  readonly content: Uint8Array;
  readonly contentId: string | null;
  readonly inline: boolean;
}

export type SignatureSource = 'html' | 'delimiter' | 'heuristic';

/** An `[image: X]` marker in `text`: its offset and length, and the `Content-ID` of the stored image it stands for. */
export interface InlineImageMarker {
  readonly start: number;
  readonly length: number;
  readonly contentId: string;
}

/**
 * A link of `text` (ADR-0108 §4): `start`/`length` is its visible text, `hiddenStart`/`hiddenLength` the ` <url>` (or ` [url]`) right after it, `href` the
 * `http`/`https` address. PERSONAL DATA: never in a log line or a metric.
 */
export interface LinkMarker {
  readonly start: number;
  readonly length: number;
  readonly hiddenStart: number;
  readonly hiddenLength: number;
  readonly href: string;
}

/** A data table of `text` (ADR-0137 §5): its offset and length, UTF-16 code units like the other marks. The text is never cut. */
export interface TableMarker {
  readonly start: number;
  readonly length: number;
}

/** A piece of a text: its offset and length, UTF-16 code units. */
export interface TextSpan {
  readonly start: number;
  readonly length: number;
}

/**
 * A message that `text` quotes (ADR-0167 §1): the whole of it from the line that announces it (`start`, `length`), where its own words start (`textStart`) and how
 * many `>` each of its lines carries (`depth`), and its author and date as the e-mail wrote them, `null` when it does not say. PERSONAL DATA, and never verified.
 */
export interface QuotedMessageMarker extends TextSpan {
  readonly textStart: number;
  readonly depth: number;
  readonly author: TextSpan | null;
  readonly date: TextSpan | null;
}

/** Reads an e-mail from its bytes. A message that cannot be read at all throws: it is a fault of that message, which the caller logs by id and skips. */
export interface InboundEmailParser {
  parse(raw: Uint8Array): Promise<ParsedEmail>;
}
