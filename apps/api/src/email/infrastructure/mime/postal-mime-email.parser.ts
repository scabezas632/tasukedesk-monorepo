import EmailReplyParser from 'email-reply-parser';
import { convert } from 'html-to-text';
import PostalMime from 'postal-mime';
import type { InboundEmailParser, ParsedAddress, ParsedEmail } from '../../application/ports/inbound-email-parser.js';

/** What HTML loses on its way to text (ADR-0048 §6): scripts, styles, every image (remote ones track the reader) and anything hidden from the reader. */
const SKIPPED = ['head', 'script', 'style', 'img', 'picture', 'svg', 'object', 'iframe', '[hidden]', '[style*="display:none"]', '[style*="display: none"]', '[style*="visibility:hidden"]', '[style*="visibility: hidden"]'];

const bareIds = (value: string | undefined): string[] => (value === undefined ? [] : [...value.matchAll(/<([^<>\s]+)>/g)].map((match) => match[1] ?? '').filter((id) => id !== ''));
type RawAddress = { address?: string | undefined; name?: string | undefined; group?: ReadonlyArray<{ address?: string | undefined; name?: string | undefined }> | undefined };
const addressesOf = (list: readonly RawAddress[] | undefined): ParsedAddress[] =>
  (list ?? []).flatMap((entry) => (entry.group ?? [entry])).flatMap((entry) => (typeof entry.address === 'string' && entry.address !== '' ? [{ address: entry.address, name: entry.name === undefined || entry.name === '' ? null : entry.name }] : []));

/** Where the quote of the previous message starts (the first quoted fragment `email-reply-parser` finds), as an offset in `text`; `null` when there is none. */
function quoteStartOf(text: string): number | null {
  const fragments = new EmailReplyParser().read(text).getFragments();
  const index = fragments.findIndex((fragment) => fragment.isQuoted());
  if (index <= 0) return null; // no quote, or nothing but a quote: nothing to fold
  const quoted = (fragments[index]?.getContent() ?? '').trimStart();
  const at = text.indexOf(quoted.slice(0, 60));
  return quoted === '' || at <= 0 ? null : at;
}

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
    const text = (plain ?? (html === null ? '' : convert(html, { wordwrap: false, selectors: SKIPPED.map((selector) => ({ selector, format: 'skip' })) })))
      .replace(/\r\n?/g, '\n')
      .replaceAll('\u0000', '')
      .normalize('NFC') // ADR-0034 §4: in NFC and without NUL, like any message
      .replace(/\s+$/, '');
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
      text,
      html,
      quoteStart: text === '' ? null : quoteStartOf(text),
      attachments: mail.attachments.map((file) => ({
        filename: typeof file.filename === 'string' && file.filename !== '' ? file.filename : 'adjunto',
        content: typeof file.content === 'string' ? new TextEncoder().encode(file.content) : new Uint8Array(file.content),
      })),
    };
  }
}
