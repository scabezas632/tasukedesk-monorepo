import type { Attachment, MessageEmailInlineImagesItem, MessageLink } from '@tasuke/sdk';
import { isExpired, isPreviewable } from './attachments';
import { webAddressOf } from './outbound-links';

/** The body of a customer's e-mail split where its quoted history starts (ADR-0048 §6): the panel folds the quote; the body keeps everything. */
export function splitQuote(body: string, quoteStart: number | null | undefined): { readonly visible: string; readonly quoted: string } {
  if (quoteStart === null || quoteStart === undefined || quoteStart <= 0 || quoteStart >= body.length) return { visible: body, quoted: '' };
  return { visible: body.slice(0, quoteStart).trimEnd(), quoted: body.slice(quoteStart) };
}

/**
 * The body of a customer's e-mail in its three parts (ADR-0073 §2): what the customer wrote, the signature the adapter found and the quoted history, in that order.
 * The panel shows the text and folds the other two; the body keeps everything. `signatureStart` is where the second part begins in the body, so that the inline
 * images of the signature are found where the adapter measured them. A signature that does not start inside the text before the quote is ignored.
 */
export function splitEmailBody(
  body: string,
  offsets: { readonly signatureStart: number | null | undefined; readonly quoteStart: number | null | undefined },
): { readonly text: string; readonly signature: string; readonly signatureStart: number; readonly quote: string } {
  const { quoted } = splitQuote(body, offsets.quoteStart);
  const ownEnd = body.length - quoted.length;
  const start = offsets.signatureStart;
  if (start === null || start === undefined || start <= 0 || start >= ownEnd) return { text: body.slice(0, ownEnd).trimEnd(), signature: '', signatureStart: ownEnd, quote: quoted };
  return { text: body.slice(0, start).trimEnd(), signature: body.slice(start, ownEnd).trimEnd(), signatureStart: start, quote: quoted };
}

/** A file of the message, as much of it as tells whether the panel may draw it. */
interface InlineFile {
  readonly id: string;
  readonly contentType: string;
  readonly scanStatus: Attachment['scanStatus'];
  readonly expiredAt: string | null;
}

export type BodySegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly attachmentId: string; readonly alt: string; readonly marker: string; readonly start: number }
  /** ADR-0108 §4-§5: the words of a link, with the address they lead to; the ` <url>` that followed them in the body is not drawn. */
  | { readonly kind: 'link'; readonly text: string; readonly href: string; readonly start: number };

const MARKER = /^\[image: ([^\]]*)\]$/;

/** The words a mark hides: the blanks after the link's words, then its address in angle brackets (text/plain) or square ones (an HTML-only e-mail, an import). */
const isHiddenAddress = (hidden: string, href: string): boolean => {
  const written = hidden.trimStart();
  return written !== hidden && (written === `<${href}>` || written === `[${href}]`);
};

/** Whether a mark is one the panel can draw: whole numbers, visible words, the address right after them, and an http or https address. */
const isDrawable = (link: MessageLink): boolean =>
  [link.start, link.length, link.hiddenStart, link.hiddenLength].every(Number.isSafeInteger) &&
  link.start >= 0 &&
  link.length > 0 &&
  link.hiddenLength > 0 &&
  link.hiddenStart === link.start + link.length &&
  webAddressOf(link.href) !== undefined;

type Mark = { readonly kind: 'image'; readonly start: number; readonly image: MessageEmailInlineImagesItem } | { readonly kind: 'link'; readonly start: number; readonly link: MessageLink };

/**
 * A part of the body as escaped text, images and links (ADR-0073 §1, ADR-0108 §4-§6): each `[image: X]` the adapter registered becomes its image, in its place, when the
 * file is on the message, is a raster image and is neither held back nor expired (ADR-0049 §4, ADR-0072); otherwise the marker stays as the text it is. Each link mark
 * makes its words a link and drops the address that follows them, only when both lie whole in the part, the hidden words are that address and it is http or https:
 * otherwise the words and the address stay as text, never half hidden (§6). `offset` is where the part starts in the body, where the adapter measured the marks.
 * Nothing here is HTML: the panel draws the text as text.
 */
export function inlineSegments(
  text: string,
  offset: number,
  images: readonly MessageEmailInlineImagesItem[],
  files: readonly InlineFile[],
  links: readonly MessageLink[] = [],
): BodySegment[] {
  const segments: BodySegment[] = [];
  let cursor = 0;
  const pushText = (value: string): void => {
    if (value === '') return;
    const last = segments.at(-1);
    if (last?.kind === 'text') segments[segments.length - 1] = { kind: 'text', text: last.text + value };
    else segments.push({ kind: 'text', text: value });
  };
  const marks: Mark[] = [...images.map((image) => ({ kind: 'image' as const, start: image.start, image })), ...links.map((link) => ({ kind: 'link' as const, start: link.start, link }))];
  for (const mark of marks.sort((a, b) => a.start - b.start)) {
    const from = mark.start - offset;
    if (from < cursor) continue;
    if (mark.kind === 'image') {
      const { image } = mark;
      const to = from + image.length;
      if (to > text.length) continue;
      const marker = text.slice(from, to);
      const alt = MARKER.exec(marker)?.[1];
      const file = files.find((candidate) => candidate.id === image.attachmentId);
      if (alt === undefined || file === undefined || !isPreviewable(file) || isExpired(file)) continue;
      pushText(text.slice(cursor, from));
      segments.push({ kind: 'image', attachmentId: image.attachmentId, alt, marker, start: image.start });
      cursor = to;
    } else {
      const { link } = mark;
      const to = from + link.length + link.hiddenLength;
      if (!isDrawable(link) || to > text.length || !isHiddenAddress(text.slice(from + link.length, to), link.href)) continue;
      pushText(text.slice(cursor, from));
      segments.push({ kind: 'link', text: text.slice(from, from + link.length), href: link.href, start: link.start });
      cursor = to;
    }
  }
  pushText(text.slice(cursor));
  return segments;
}
