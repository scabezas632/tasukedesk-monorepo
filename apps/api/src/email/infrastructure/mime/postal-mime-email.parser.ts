import PostalMime from 'postal-mime';
import type { InboundEmailParser, ParsedAddress, ParsedAttachment, ParsedEmail } from '../../application/ports/inbound-email-parser.js';
import { EMAIL_TEXT_OPTIONS, type HtmlImage, htmlToEmailText, htmlToText } from '../../../shared/infrastructure/text/html-to-text.js';
import { withoutFieldRequestLinks } from '../../../shared/kernel/field-request-link.js';
import { anchorsOf, cidImagesOf, signatureHeadOf } from './html-marks.js';
import { type CidImage, findSignature, isWritableLabel, linkMarksOf, placeCidMarkers, processImageMarkers, quoteStartOf, removeRepeatedLinks } from './inbound-body.js';
import { type QuotedChain, quotedChainOf } from './quoted-chain.js';

/** The body as it is kept (ADR-0034 §4): line ends, no NUL, NFC. */
const normalizedText = (text: string): string => text.replace(/\r\n?/g, '\n').replaceAll('\u0000', '').normalize('NFC');

/** What the body is made of before the cleaning: its text, whether it comes from the HTML and the text of each data table in it, in order (ADR-0137). */
interface BodySource {
  readonly text: string;
  /** The HTML converted with its data tables in columns (`EMAIL_TEXT_OPTIONS`, ADR-0137 §3), which the signature mark must be read with too. */
  readonly inColumns: boolean;
  readonly tables: readonly string[];
}

/**
 * ADR-0137 §3: what an `<img>` of the HTML stands for in a body made from it. A `cid:` image of a stored part, as the `[image: X]` marker the Gmail text
 * writes (X the `alt`, else the file name, the two the cleaning matches it by); any other image, a remote one included, is dropped.
 */
function imageMarkerOf(image: HtmlImage, files: readonly ParsedAttachment[]): string {
  if (!/^cid:/i.test(image.src.trim())) return '';
  let contentId = image.src.trim().slice(4);
  try {
    contentId = decodeURIComponent(contentId);
  } catch {
    // a malformed escape: keep the reference as written
  }
  const file = files.find((candidate) => candidate.contentId?.toLowerCase() === contentId.toLowerCase());
  if (file === undefined) return '';
  const label = isWritableLabel(image.alt) ? image.alt : isWritableLabel(file.filename) ? file.filename : '';
  return label === '' ? '' : `[image: ${label}]`;
}

/**
 * ADR-0137 §5: where each data table stands in the final `text`: its own text, searched in order from where the one before ends, so the cleaning that
 * rewrote a table (a repeated link in one of its cells) leaves it unmarked rather than misplaced. A mark that crosses one of `boundaries` (the quote, the
 * signature) is dropped; the text is never cut.
 */
function tablesIn(text: string, tables: readonly string[], boundaries: ReadonlyArray<number | null>): Array<{ start: number; length: number }> {
  const marks: Array<{ start: number; length: number }> = [];
  let from = 0;
  for (const table of tables) {
    const start = table === '' ? -1 : text.indexOf(table, from);
    if (start < 0) continue;
    from = start + table.length;
    if (boundaries.some((boundary) => boundary !== null && start < boundary && boundary < start + table.length)) continue;
    marks.push({ start, length: table.length });
  }
  return marks;
}

/**
 * ADR-0167 §2: where the quoted history starts and where what the sender wrote ends. The history of a reply starts at the first message told apart, or at the
 * quote found before it. A forward keeps the quote it had: what it brings is what the e-mail says, so only the signature is looked for before it.
 */
function historyOf(text: string, chain: QuotedChain, forwarded: boolean): { readonly quoteStart: number | null; readonly ownEnd: number | null } {
  const quote = text === '' ? null : quoteStartOf(text);
  const [first] = chain.messages;
  if (first === undefined) return { quoteStart: quote, ownEnd: quote };
  const ownEnd = Math.min(quote ?? first.start, first.start);
  return { quoteStart: forwarded ? quote : ownEnd, ownEnd };
}

/** The subject of a forward, in the languages of `quotedChainOf`, maybe after the label a mail server adds (`[EXTERNO] RV: …`). Outlook says it nowhere else once a comment is above it. */
const FORWARD_SUBJECT = /^\s{0,5}(?:\[[^\]]{0,40}\]\s{0,5}){0,3}(?:rv|fw|fwd|enc|tr|wg)\s?:/i;

const bareIds = (value: string | undefined): string[] => (value === undefined ? [] : [...value.matchAll(/<([^<>\s]+)>/g)].map((match) => match[1] ?? '').filter((id) => id !== ''));
type RawAddress = { address?: string | undefined; name?: string | undefined; group?: ReadonlyArray<{ address?: string | undefined; name?: string | undefined }> | undefined };
const addressesOf = (list: readonly RawAddress[] | undefined): ParsedAddress[] =>
  (list ?? []).flatMap((entry) => (entry.group ?? [entry])).flatMap((entry) => (typeof entry.address === 'string' && entry.address !== '' ? [{ address: entry.address, name: entry.name === undefined || entry.name === '' ? null : entry.name }] : []));

/**
 * `InboundEmailParser` over `postal-mime` (no dependencies, maintained, decodes MIME, RFC 2047 words and charsets). HTML-only mail becomes text with
 * `html-to-text`, sanitized; the start of the quoted history comes from `email-reply-parser` (the body keeps the quote, the panel folds it).
 */
export class PostalMimeEmailParser implements InboundEmailParser {
  async parse(raw: Uint8Array): Promise<ParsedEmail> {
    const mail = await PostalMime.parse(raw);
    const headers = (name: string): string[] => mail.headers.filter((header) => header.key === name).map((header) => header.value);
    const first = (name: string): string | null => headers(name)[0]?.trim() ?? null;
    const contentType = (first('content-type') ?? '').toLowerCase();
    // ADR-0145 §5: before anything is measured or kept, so neither the body nor the copy of the original holds a link that works.
    const html = typeof mail.html === 'string' && mail.html !== '' ? withoutFieldRequestLinks(mail.html, 'html') : null;
    const plain = typeof mail.text === 'string' && mail.text.trim() !== '' ? withoutFieldRequestLinks(mail.text, 'text') : null;
    const attachments: ParsedAttachment[] = mail.attachments.map((file) => {
      const contentId = typeof file.contentId === 'string' ? file.contentId.trim().replace(/^<(.*)>$/, '$1') : '';
      return {
        filename: typeof file.filename === 'string' && file.filename !== '' ? file.filename : 'adjunto',
        content: typeof file.content === 'string' ? new TextEncoder().encode(file.content) : new Uint8Array(file.content),
        contentId: contentId === '' ? null : contentId,
        inline: false, // set by `body`, which reads the HTML
      };
    });
    const source = this.source(plain, html, attachments);
    const body = this.body(source, html, attachments, FORWARD_SUBJECT.test(mail.subject ?? ''));
    const from = addressesOf(mail.from === undefined ? [] : [mail.from])[0] ?? null;
    return {
      messageId: bareIds(mail.messageId)[0] ?? null,
      inReplyTo: bareIds(mail.inReplyTo),
      references: bareIds(mail.references),
      from,
      to: addressesOf(mail.to),
      cc: addressesOf(mail.cc),
      subject: typeof mail.subject === 'string' ? mail.subject : null,
      autoSubmitted: first('auto-submitted'),
      precedence: first('precedence'),
      deliveryReport: contentType.startsWith('multipart/report') && /report-type\s*=\s*"?delivery-status/.test(contentType),
      authenticationResults: headers('authentication-results'),
      text: body.text,
      html,
      quoteStart: body.quoteStart,
      attachments: body.attachments,
      signatureStart: body.signatureStart,
      signatureSource: body.signatureSource,
      inlineImages: body.inlineImages,
      links: body.links,
      tables: body.tables,
      quotedMessages: body.quotedMessages,
      forwardsQuoted: body.forwardsQuoted,
      cleaning: body.cleaning,
    };
  }

  /**
   * Where the body comes from (ADR-0048 §6, ADR-0137 §1): the HTML when it has a data table (ADR-0137 §2), even if there is a `text/plain` part, whose
   * table the customer's mail program writes one cell per line; else the `text/plain` part; else the HTML. Only the first reads the tables of the HTML
   * (ADR-0137 §3); in any other case the body is exactly what it was, the `text/plain` part or the HTML converted as before (layout tables included).
   * ADR-0167 §3: the HTML too when only it tells apart the messages the e-mail quotes.
   */
  private source(plain: string | null, html: string | null, files: readonly ParsedAttachment[]): BodySource {
    if (html === null) return { text: plain ?? '', inColumns: false, tables: [] };
    return this.inColumns(html, files) ?? this.withChain(plain, html, files) ?? { text: plain ?? htmlToText(html), inColumns: false, tables: [] };
  }

  /** ADR-0167 §3: the HTML when the `text/plain` part does not tell the quoted messages apart and it does; `undefined` otherwise, or when its conversion fails. */
  private withChain(plain: string | null, html: string, files: readonly ParsedAttachment[]): BodySource | undefined {
    if (plain === null || quotedChainOf(normalizedText(plain)).messages.length > 0) return undefined;
    try {
      const { text } = htmlToEmailText(html, (image) => imageMarkerOf(image, files));
      return quotedChainOf(normalizedText(text)).messages.length === 0 ? undefined : { text, inColumns: true, tables: [] };
    } catch {
      return undefined; // html-to-text failed on this HTML: the text part
    }
  }

  /**
   * ADR-0137 §1, §3: the HTML with its data tables in columns, or `undefined` when it has none, when they cannot be placed in the text with the images, or when
   * the conversion fails on this HTML. Then the body is the one the mail always had: a mail is never lost, nor its body switched to the HTML, because of a table.
   */
  private inColumns(html: string, files: readonly ParsedAttachment[]): BodySource | undefined {
    try {
      if (htmlToEmailText(html).tables.length === 0) return undefined;
      const placed = htmlToEmailText(html, (image) => imageMarkerOf(image, files));
      if (placed.tables.length === 0) return undefined;
      return { text: placed.text, inColumns: true, tables: placed.tables.map((mark) => placed.text.slice(mark.start, mark.start + mark.length)) };
    } catch {
      return undefined; // html-to-text failed on this HTML: the body it had before ADR-0137
    }
  }

  /**
   * ADR-0073 §1-2, in this order: the usual normalization (ADR-0034 §4: line ends, no NUL, NFC), the repeated links, the pictures Outlook writes as `[cid:X]` (ADR-0166 §3), the signature on that text (which
   * rule 3 needs), the image markers, and last `quoteStart`, `signatureStart`, the quoted messages (ADR-0167) and the link marks (ADR-0108 §4), measured on exactly the text returned. The
   * marks cross that text with the links of the HTML, which an HTML-only body comes from too.
   */
  private body(source: BodySource, html: string | null, files: readonly ParsedAttachment[], forward: boolean): Pick<ParsedEmail, 'text' | 'quoteStart' | 'attachments' | 'signatureStart' | 'signatureSource' | 'inlineImages' | 'links' | 'tables' | 'quotedMessages' | 'forwardsQuoted' | 'cleaning'> {
    const normalized = normalizedText(source.text);
    const references = html === null ? [] : cidImagesOf(html);
    const head = html === null ? null : (signatureHeadOf(html, source.inColumns ? EMAIL_TEXT_OPTIONS : undefined)?.normalize('NFC') ?? null);
    const linked = removeRepeatedLinks(normalized);
    const pasted = placeCidMarkers(linked.text, files);
    const referenced = new Set([...references.map((image) => image.contentId), ...pasted.located.map((image) => image.contentId.toLowerCase())]);
    const attachments = files.map((file) => ({ ...file, inline: file.contentId !== null && referenced.has(file.contentId.toLowerCase()) }));
    const images: CidImage[] = references.flatMap(({ contentId, alt }) => {
      const file = attachments.find((candidate) => candidate.contentId?.toLowerCase() === contentId);
      return file?.contentId == null ? [] : [{ alt, filename: file.filename, contentId: file.contentId }];
    });
    const own = historyOf(pasted.text, quotedChainOf(pasted.text), forward).ownEnd; // ADR-0167 §2: a rule above the history opens no signature
    const signature = findSignature(pasted.text, own, head);
    const markers = processImageMarkers(pasted.text, { signatureStart: signature?.start ?? null, quoteStart: own, images, located: pasted.located });
    const text = markers.text.replace(/\s+$/, '');
    const chain = quotedChainOf(text);
    const forwarded = forward || chain.forwarded;
    const { quoteStart, ownEnd } = historyOf(text, chain, forwarded);
    const signatureStart = signature === null ? null : markers.map(signature.start);
    const folds = signature !== null && signatureStart !== null && signatureStart < (ownEnd ?? text.length);
    return {
      text,
      quoteStart,
      attachments,
      signatureStart: folds ? signatureStart : null,
      signatureSource: folds ? signature.source : null,
      inlineImages: markers.inlineImages.filter((marker) => marker.start + marker.length <= text.length),
      links: html === null ? [] : linkMarksOf(text, anchorsOf(html)),
      tables: tablesIn(text, source.tables.map(normalizedText), [ownEnd, folds ? signatureStart : null]),
      quotedMessages: chain.messages,
      forwardsQuoted: forwarded && chain.messages.length > 0,
      cleaning: { links: linked.links, phones: linked.phones, images: markers.removed },
    };
  }
}
