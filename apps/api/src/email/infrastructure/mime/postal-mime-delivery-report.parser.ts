import PostalMime from 'postal-mime';
import type { DeliveryReport, DeliveryReportParser, DsnRecipient, ReportedOriginal } from '../../application/ports/delivery-report.parser.js';

/** The value of an address field without its type (`rfc822; <a@b>` → `a@b`). */
const addressOf = (value: string | undefined): string | null => {
  if (value === undefined) return null;
  const address = value.slice(value.indexOf(';') + 1).trim().replace(/^<(.*)>$/, '$1').trim();
  return address === '' ? null : address;
};

/**
 * RFC 3464 §2.1-2.3: the per-recipient blocks of a `message/delivery-status` part, the groups of fields after the first (per-message) one, split by blank
 * lines, with folded lines unfolded. Only the fields ADR-0061 reads; the free text (`Diagnostic-Code`) is never kept.
 */
export function recipientBlocksOf(text: string): DsnRecipient[] {
  const groups = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]+/g, ' ').split(/\n\s*\n/).filter((group) => group.trim() !== '');
  return groups.slice(1).map((group) => {
    const fields = new Map<string, string>();
    for (const line of group.split('\n')) {
      const colon = line.indexOf(':');
      if (colon > 0) fields.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
    return {
      finalRecipient: addressOf(fields.get('final-recipient')),
      originalRecipient: addressOf(fields.get('original-recipient')),
      action: fields.get('action')?.toLowerCase() ?? null,
      status: /^\d\.\d{1,3}\.\d{1,3}/.exec(fields.get('status') ?? '')?.[0] ?? null,
    };
  }).filter((block) => block.finalRecipient !== null || block.action !== null || block.status !== null);
}

const textOf = (content: ArrayBuffer | Uint8Array | string): string => (typeof content === 'string' ? content : new TextDecoder().decode(content));

/** The `Message-ID` and `To` of the original message's headers, read by postal-mime (folding, encoded words, groups). */
async function originalOf(headers: string): Promise<ReportedOriginal> {
  const original = await PostalMime.parse(headers.includes('\n\n') || headers.includes('\r\n\r\n') ? headers : `${headers}\r\n\r\n`);
  const messageId = /<([^<>\s]+)>/.exec(original.messageId ?? '')?.[1] ?? null;
  const to = (original.to ?? []).flatMap((entry) => entry.group ?? [entry]).flatMap((entry) => (typeof entry.address === 'string' && entry.address !== '' ? [entry.address] : []));
  return { messageId, to };
}

/**
 * `DeliveryReportParser` over `postal-mime` (no new dependency): it surfaces the `message/delivery-status`, `text/rfc822-headers` and `message/rfc822`
 * parts of a report as attachments with their MIME type (`forceRfc822Attachments` keeps a `message/rfc822` one from being inlined into the body).
 */
export class PostalMimeDeliveryReportParser implements DeliveryReportParser {
  async parse(raw: Uint8Array): Promise<DeliveryReport> {
    const mail = await PostalMime.parse(raw, { forceRfc822Attachments: true });
    const part = (...types: string[]): string | undefined => {
      const found = mail.attachments.find((attachment) => types.includes(attachment.mimeType.toLowerCase()));
      return found === undefined ? undefined : textOf(found.content);
    };
    const status = part('message/delivery-status');
    const headers = part('text/rfc822-headers', 'message/rfc822');
    return { recipients: status === undefined ? [] : recipientBlocksOf(status), original: headers === undefined ? null : await originalOf(headers) };
  }
}
