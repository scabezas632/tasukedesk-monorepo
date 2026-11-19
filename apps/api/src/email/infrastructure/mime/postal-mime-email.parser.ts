import PostalMime from 'postal-mime';
import type { InboundEmailParser, ParsedAddress, ParsedAttachment, ParsedEmail } from '../../application/ports/inbound-email-parser.js';
import { htmlToText } from '../../../shared/infrastructure/text/html-to-text.js';
import { anchorsOf, cidImagesOf, signatureHeadOf } from './html-marks.js';
import { type CidImage, findSignature, linkMarksOf, processImageMarkers, quoteStartOf, removeRepeatedLinks } from './inbound-body.js';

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
    const html = typeof mail.html === 'string' && mail.html !== '' ? mail.html : null;
    const plain = typeof mail.text === 'string' && mail.text.trim() !== '' ? mail.text : null;
    const attachments: ParsedAttachment[] = mail.attachments.map((file) => {
      const contentId = typeof file.contentId === 'string' ? file.contentId.trim().replace(/^<(.*)>$/, '$1') : '';
      return {
        filename: typeof file.filename === 'string' && file.filename !== '' ? file.filename : 'adjunto',
        content: typeof file.content === 'string' ? new TextEncoder().encode(file.content) : new Uint8Array(file.content),
        contentId: contentId === '' ? null : contentId,
        inline: false, // set by `body`, which reads the HTML
      };
    });
    const body = this.body(plain ?? (html === null ? '' : htmlToText(html)), html, attachments);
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
      cleaning: body.cleaning,
    };
  }

  /**
   * ADR-0073 §1-2, in this order: the usual normalization (ADR-0034 §4: line ends, no NUL, NFC), the repeated links, the signature on that text (which
   * rule 3 needs), the image markers, and last `quoteStart`, `signatureStart` and the link marks (ADR-0108 §4), measured on exactly the text returned. The
   * marks cross that text with the links of the HTML, which an HTML-only body comes from too.
   */
  private body(source: string, html: string | null, files: readonly ParsedAttachment[]): Pick<ParsedEmail, 'text' | 'quoteStart' | 'attachments' | 'signatureStart' | 'signatureSource' | 'inlineImages' | 'links' | 'cleaning'> {
    const normalized = source.replace(/\r\n?/g, '\n').replaceAll('\u0000', '').normalize('NFC');
    const references = html === null ? [] : cidImagesOf(html);
    const head = html === null ? null : (signatureHeadOf(html)?.normalize('NFC') ?? null);
    const referenced = new Set(references.map((image) => image.contentId));
    const attachments = files.map((file) => ({ ...file, inline: file.contentId !== null && referenced.has(file.contentId.toLowerCase()) }));
    const images: CidImage[] = references.flatMap(({ contentId, alt }) => {
      const file = attachments.find((candidate) => candidate.contentId?.toLowerCase() === contentId);
      return file?.contentId == null ? [] : [{ alt, filename: file.filename, contentId: file.contentId }];
    });
    const linked = removeRepeatedLinks(normalized);
    const linkedQuote = quoteStartOf(linked.text);
    const signature = findSignature(linked.text, linkedQuote, head);
    const markers = processImageMarkers(linked.text, { signatureStart: signature?.start ?? null, quoteStart: linkedQuote, images });
    const text = markers.text.replace(/\s+$/, '');
    const quoteStart = text === '' ? null : quoteStartOf(text);
    const signatureStart = signature === null ? null : markers.map(signature.start);
    const folds = signature !== null && signatureStart !== null && signatureStart < (quoteStart ?? text.length);
    return {
      text,
      quoteStart,
      attachments,
      signatureStart: folds ? signatureStart : null,
      signatureSource: folds ? signature.source : null,
      inlineImages: markers.inlineImages.filter((marker) => marker.start + marker.length <= text.length),
      links: html === null ? [] : linkMarksOf(text, anchorsOf(html)),
      cleaning: { links: linked.links, phones: linked.phones, images: markers.removed },
    };
  }
}
