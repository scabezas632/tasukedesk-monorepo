import { randomBytes } from 'node:crypto';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';

/** A reply as an e-mail (ADR-0048 §8). PERSONAL DATA: the addresses, the names and the text. `Message-ID`s without angle brackets. */
export interface ComposedEmail {
  readonly from: { readonly name: string; readonly address: string };
  readonly to: { readonly name: string; readonly address: string };
  readonly cc: readonly string[];
  readonly replyTo: string;
  readonly subject: string;
  readonly messageId: string;
  readonly inReplyTo: string | null;
  readonly references: readonly string[];
  readonly date: Date;
  readonly text: string;
  readonly attachments: ReadonlyArray<{ readonly filename: string; readonly contentType: string; readonly content: Uint8Array }>;
  /**
   * An automatic notice (ADR-0050 §5, ADR-0035 §4): `Auto-Submitted: auto-replied` (RFC 3834) and `X-Auto-Response-Suppress: All`, so that other automatic
   * responders do not answer it and no loop starts. A reply an agent wrote is never one.
   */
  readonly autoReplied?: boolean;
}

const CRLF = '\r\n';
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;
const BREAK = /[\r\n]/;

/** A value of ours a header carries (an address, a Message-ID): one line. A line break would let it write another header: a bug of ours, never sent. */
function line(value: string): string {
  if (BREAK.test(value)) throw new Error('A header value cannot hold a line break');
  return value;
}

/**
 * Free text a header carries (the customer's subject, a name, a file name): its line breaks and other control characters become one space, so it stays one
 * line (no header injection) and the reply still goes out; what is not ASCII is then encoded (RFC 2047, RFC 2231).
 */
const freeText = (value: string): string => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();

/** RFC 2047 encoded words (UTF-8, base64), each under 75 characters, a character never split between two. ASCII text stays as it is. */
function encodedWords(text: string): string {
  if (ASCII_PRINTABLE.test(text)) return text;
  const words: string[] = [];
  let chunk = '';
  for (const char of text) {
    if (Buffer.byteLength(chunk + char, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk !== '') words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`).join(`${CRLF} `);
}

/** `Name <address>`: an ASCII name quoted (its quotes and backslashes escaped), any other one encoded. */
function mailbox(raw: string, address: string): string {
  const name = freeText(raw);
  line(address);
  if (name.trim() === '') return `<${address}>`;
  const display = ASCII_PRINTABLE.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : encodedWords(name);
  return `${display} <${address}>`;
}

const base64Lines = (content: Uint8Array): string => (Buffer.from(content).toString('base64').match(/.{1,76}/g) ?? []).join(CRLF);
/** RFC 2231: a file name in UTF-8, percent-encoded. */
const extendedName = (filename: string): string => `UTF-8''${encodeURIComponent(freeText(filename)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/**
 * The bytes of a reply (RFC 5322, MIME), 7-bit clean: the headers of ADR-0048 §8 (our `Message-ID`, `In-Reply-To` and `References`, `Reply-To`), the text
 * in UTF-8 base64 and the files of the reply, each with its name (RFC 2231). Only what it is given: one reply, never anything else of the thread.
 */
export function composeEmail(email: ComposedEmail): Uint8Array {
  const headers = [
    `From: ${mailbox(email.from.name, email.from.address)}`,
    `To: ${mailbox(email.to.name, email.to.address)}`,
    ...(email.cc.length === 0 ? [] : [`Cc: ${email.cc.map((address) => `<${line(address)}>`).join(`,${CRLF} `)}`]),
    `Reply-To: <${line(email.replyTo)}>`,
    `Subject: ${encodedWords(freeText(email.subject))}`,
    `Date: ${email.date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${line(email.messageId)}>`,
    ...(email.inReplyTo === null ? [] : [`In-Reply-To: <${line(email.inReplyTo)}>`]),
    ...(email.references.length === 0 ? [] : [`References: ${email.references.map((id) => `<${line(id)}>`).join(`${CRLF} `)}`]),
    ...(email.autoReplied === true ? ['Auto-Submitted: auto-replied', 'X-Auto-Response-Suppress: All'] : []),
    'MIME-Version: 1.0',
  ];
  const textPart = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(new TextEncoder().encode(email.text))];
  if (email.attachments.length === 0) return new TextEncoder().encode([...headers, ...textPart, ''].join(CRLF));
  const boundary = `tasuke-${randomBytes(12).toString('hex')}`;
  const parts = [
    textPart.join(CRLF),
    ...email.attachments.map((file) =>
      [
        `Content-Type: ${line(file.contentType).replace(/;.*$/, '')}; name="${encodedWords(freeText(file.filename).replace(/["\\]/g, '_'))}"`,
        `Content-Disposition: attachment; filename*=${extendedName(file.filename)}`,
        'Content-Transfer-Encoding: base64',
        '',
        base64Lines(file.content),
      ].join(CRLF),
    ),
  ];
  return new TextEncoder().encode([...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts.map((part) => `--${boundary}${CRLF}${part}`), `--${boundary}--`, ''].join(CRLF));
}

/** The system texts the customer reads under a reply (ADR-0048 §8), in the language of the product. */
const TEXTS: Readonly<Record<CustomerLanguage, { readonly footer: (number: string) => string; readonly quoted: (when: string) => string; readonly noSubject: string }>> = {
  es: { footer: (number) => `Ticket ${number} · Para seguir la conversación, responde a este correo.`, quoted: (when) => `Mensaje del ${when}:`, noSubject: 'Tu solicitud' },
  en: { footer: (number) => `Ticket ${number} · To continue the conversation, reply to this email.`, quoted: (when) => `Message of ${when}:`, noSubject: 'Your request' },
};

const whenOf = (at: Date, language: CustomerLanguage): string =>
  `${new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(at).replace(/\./g, '')} UTC`;

/**
 * The text of a reply (ADR-0048 §8): what the agent wrote, the product's signature (after the usual `-- ` line), a line with the ticket number in the
 * customer's language, and, when there is one to quote (ADR-0073 §3), the last message of the customer under a header line; no quote, no header.
 */
export function replyTextOf(input: { readonly body: string; readonly signature: string | null; readonly ticketNumber: string; readonly language: CustomerLanguage; readonly quote: { readonly body: string; readonly at: Date } | null }): string {
  const texts = TEXTS[input.language];
  const blocks = [input.body.trimEnd()];
  if (input.signature !== null && input.signature.trim() !== '') blocks.push(`-- \n${input.signature.trimEnd()}`);
  blocks.push(texts.footer(input.ticketNumber));
  if (input.quote !== null && input.quote.body.trim() !== '') blocks.push(`${texts.quoted(whenOf(input.quote.at, input.language))}\n${input.quote.body.split('\n').map((quoted) => `> ${quoted}`).join('\n')}`);
  return blocks.join('\n\n');
}

/** ADR-0048 §8: the customer's subject with only `Re:` in front (never repeated), never the ticket number. */
export function replySubjectOf(customerSubject: string | null, language: CustomerLanguage): string {
  const subject = (customerSubject ?? TEXTS[language].noSubject).trim();
  return /^re\s*:/i.test(subject) ? subject : `Re: ${subject}`;
}
