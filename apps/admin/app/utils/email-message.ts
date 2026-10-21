import type { Attachment, MessageEmailInlineImagesItem } from '@tasuke/sdk';
import { isExpired, isPreviewable } from './attachments';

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
  | { readonly kind: 'image'; readonly attachmentId: string; readonly alt: string; readonly marker: string; readonly start: number };

const MARKER = /^\[image: ([^\]]*)\]$/;

/**
 * A part of the body as escaped text and images (ADR-0073 §1): each `[image: X]` the adapter registered becomes its image, in its place, when the file is on the
 * message, is a raster image and is neither held back nor expired (ADR-0049 §4, ADR-0072); otherwise the marker stays as the text it is. `offset` is where the
 * part starts in the body, where the adapter measured the markers. Nothing here is HTML: the panel draws the text as text.
 */
export function inlineSegments(text: string, offset: number, images: readonly MessageEmailInlineImagesItem[], files: readonly InlineFile[]): BodySegment[] {
  const segments: BodySegment[] = [];
  let cursor = 0;
  const pushText = (value: string): void => {
    if (value === '') return;
    const last = segments.at(-1);
    if (last?.kind === 'text') segments[segments.length - 1] = { kind: 'text', text: last.text + value };
    else segments.push({ kind: 'text', text: value });
  };
  for (const image of [...images].sort((a, b) => a.start - b.start)) {
    const from = image.start - offset;
    const to = from + image.length;
    if (from < cursor || to > text.length) continue;
    const marker = text.slice(from, to);
    const alt = MARKER.exec(marker)?.[1];
    const file = files.find((candidate) => candidate.id === image.attachmentId);
    if (alt === undefined || file === undefined || !isPreviewable(file) || isExpired(file)) continue;
    pushText(text.slice(cursor, from));
    segments.push({ kind: 'image', attachmentId: image.attachmentId, alt, marker, start: image.start });
    cursor = to;
  }
  pushText(text.slice(cursor));
  return segments;
}
