import { isAllowedHref } from '@tasuke/contracts/message-markdown';
import { literalMarkdownOf, MAX_MARKDOWN_BODY } from '../../shared/kernel/message-body.js';
import type { LiteralBodyPart } from '../../shared/kernel/message-body.js';
import { LINEAR_COPY } from './linear-copy.js';

/**
 * How much of a comment's text enters the ticket, in code points (links' texts included): far more than a comment usually holds, and short enough that the
 * body stays a markdown body (ADR-0087 §1: 25,000 characters) even when every character must be escaped.
 */
export const LINEAR_COMMENT_TEXT_MAX = 10_000;

/** A link or an image of Linear's markdown: `[text](address)` or `![alt](address)`, with an optional title. Nested brackets are left as text. */
const LINK = /(!?)\[([^\]\n]*)\]\(\s*([^\s()]+)(?:\s+"[^"\n]*")?\s*\)/g;
/** Where Linear keeps the files uploaded to a comment (signed, behind the workspace's sign-in). */
const LINEAR_UPLOADS = 'uploads.linear.app';

const isLinearUpload = (href: string): boolean => {
  try {
    return new URL(href).hostname === LINEAR_UPLOADS;
  } catch {
    return false;
  }
};

/** The comment as literal pieces: text, the https links the subset takes, and a short note in place of each image or uploaded file. */
function partsOf(markdown: string): LiteralBodyPart[] {
  const parts: LiteralBodyPart[] = [];
  let from = 0;
  for (const match of markdown.matchAll(LINK)) {
    const [whole, bang = '', label = '', href = ''] = match;
    if (match.index > from) parts.push({ type: 'text', value: markdown.slice(from, match.index) });
    from = match.index + whole.length;
    // Golden rule 7: no file reaches an integration, and none is brought from one; a remote image never becomes part of a message either.
    if (bang === '!') parts.push({ type: 'text', value: LINEAR_COPY.droppedImage(label) });
    else if (isLinearUpload(href)) parts.push({ type: 'text', value: LINEAR_COPY.droppedFile(label) });
    else if (isAllowedHref(href) && /^https:/i.test(href) && label.trim() !== '') parts.push({ type: 'link', value: label, href });
    else parts.push({ type: 'text', value: label });
  }
  if (from < markdown.length) parts.push({ type: 'text', value: markdown.slice(from) });
  return parts;
}

/** The pieces cut to `budget` code points of text (never inside a surrogate pair); `true` when something was cut. */
function cut(parts: readonly LiteralBodyPart[], budget: number): { readonly parts: LiteralBodyPart[]; readonly truncated: boolean } {
  const kept: LiteralBodyPart[] = [];
  let left = budget;
  for (const part of parts) {
    if (part.type === 'image') continue; // never produced here
    const chars = [...part.value];
    if (chars.length <= left) {
      kept.push(part);
      left -= chars.length;
      continue;
    }
    if (left > 0) kept.push({ type: 'text', value: chars.slice(0, left).join('') });
    return { parts: kept, truncated: true };
  }
  return { parts: kept, truncated: false };
}

/**
 * ADR-0124 §3 and ADR-0087 §1, §3: the body of the message a comment written in Linear becomes, as the panel's MARKDOWN: its text read literally (Linear's
 * marks are escaped, as a reply written in Slack, ADR-0096 §3), each `https` link kept as a link of the subset (ADR-0108 §5), each image and each file uploaded
 * to Linear left out with a short note of its name (golden rule 7: no file comes from an integration), cut to `LINEAR_COMMENT_TEXT_MAX` code points with a
 * mark. A comment with nothing left says so instead of being empty. PERSONAL DATA in and out: never logged.
 */
export function messageBodyOfLinearComment(markdown: string): string {
  const parts = partsOf(markdown);
  for (let budget = LINEAR_COMMENT_TEXT_MAX; budget > 0; budget = Math.floor(budget / 2)) {
    const kept = cut(parts, budget);
    const body = literalMarkdownOf(kept.truncated ? [...kept.parts, { type: 'text', value: `… ${LINEAR_COPY.truncatedComment}` }] : kept.parts);
    if (body.length > MAX_MARKDOWN_BODY) continue;
    return body.trim() === '' ? literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.emptyComment }]) : body;
  }
  return literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.emptyComment }]);
}
