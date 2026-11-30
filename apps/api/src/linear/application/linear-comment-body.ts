import { isAllowedHref } from '@tasuke/contracts/message-markdown';
import { literalMarkdownOf, MAX_MARKDOWN_BODY, plainTextOf } from '../../shared/kernel/message-body.js';
import type { LiteralBodyPart } from '../../shared/kernel/message-body.js';
import { LINEAR_COPY } from './linear-copy.js';

/**
 * How much of a comment's text enters the ticket, in code points (links' texts included): far more than a comment usually holds, and short enough that the
 * body stays a markdown body (ADR-0087 §1: 25,000 characters) even when every character must be escaped.
 */
export const LINEAR_COMMENT_TEXT_MAX = 10_000;

/** A link or an image of Linear's markdown: `[text](address)` or `![alt](address)`, with an optional title. Nested brackets are left as text. */
const LINK = /(!?)\[([^\]\n]*)\]\(\s*([^\s()]+)(?:\s+"[^"\n]*")?\s*\)/g;
/**
 * A host that serves Linear's files: any subdomain of `linear.app` (`uploads.linear.app` keeps a comment's uploads, signed, behind the workspace's sign-in;
 * others serve its public assets). `linear.app` itself serves pages (an issue, a project), which are links like any other.
 */
const isLinearFileHost = (hostname: string): boolean => hostname.toLowerCase().endsWith('.linear.app');

const isLinearUpload = (href: string): boolean => {
  try {
    return isLinearFileHost(new URL(href).hostname);
  } catch {
    return false;
  }
};

/**
 * An address on a Linear file host in any spelling text can hold it: with or without a scheme, inside an autolink, a markdown destination, a reference
 * definition or an HTML attribute, in any letter case. It runs until whitespace or a delimiter of those forms, so the signed part never stays behind.
 */
const LINEAR_FILE_ADDRESS = /(?:[a-z][a-z0-9+.-]*:)?(?:\/\/)?(?:[a-z0-9-]+\.)+linear\.app(?![a-z0-9.-])[^\s<>"'`\]]*/gi;

/** The text with every address of a Linear file in it replaced by the file note (golden rule 7: no file, nor the address of one, comes from an integration). */
const withoutLinearFiles = (text: string): string => text.replace(LINEAR_FILE_ADDRESS, () => LINEAR_COPY.droppedLinearFile);

const hasLinearFile = (text: string): boolean => {
  LINEAR_FILE_ADDRESS.lastIndex = 0;
  const found = LINEAR_FILE_ADDRESS.test(text);
  LINEAR_FILE_ADDRESS.lastIndex = 0;
  return found;
};

/** The comment as literal pieces: text, the https links the subset takes, and a short note in place of each image or uploaded file. */
function partsOf(markdown: string): LiteralBodyPart[] {
  const parts: LiteralBodyPart[] = [];
  let from = 0;
  for (const match of markdown.matchAll(LINK)) {
    const [whole, bang = '', label = '', destination = ''] = match;
    const href = destination.replace(/^<(.*)>$/, '$1'); // CommonMark's angle-bracket destination
    if (match.index > from) parts.push({ type: 'text', value: markdown.slice(from, match.index) });
    from = match.index + whole.length;
    // Golden rule 7: no file reaches an integration, and none is brought from one; a remote image never becomes part of a message either.
    if (bang === '!') parts.push({ type: 'text', value: LINEAR_COPY.droppedImage(withoutLinearFiles(label)) });
    else if (isLinearUpload(href)) parts.push({ type: 'text', value: LINEAR_COPY.droppedFile(withoutLinearFiles(label)) });
    else if (isAllowedHref(href) && /^https:/i.test(href) && label.trim() !== '' && !hasLinearFile(label)) parts.push({ type: 'link', value: label, href });
    else parts.push({ type: 'text', value: withoutLinearFiles(label) });
  }
  if (from < markdown.length) parts.push({ type: 'text', value: markdown.slice(from) });
  // Every form the pattern above does not read (angle brackets, other titles, references, bare addresses, HTML) stays text: scrubbed of Linear's files here.
  return parts.map((part) => (part.type === 'text' ? { type: 'text', value: withoutLinearFiles(part.value) } : part));
}

/**
 * The last guard, on what the body reads as (the allow-list stance: whatever the conversion kept, no Linear file address leaves it): a body whose text still
 * holds one is rebuilt from that text, scrubbed, as plain literal text.
 */
function scrubbed(body: string): string {
  const text = plainTextOf(body, 'MARKDOWN');
  return hasLinearFile(text) || hasLinearFile(body.replace(/\\/g, '')) ? literalMarkdownOf([{ type: 'text', value: withoutLinearFiles(text) }]) : body;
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
 * to Linear left out with a short note of its name (an address of a Linear file host in any other form too) (golden rule 7: no file comes from an integration), cut to `LINEAR_COMMENT_TEXT_MAX` code points with a
 * mark. A comment with nothing left says so instead of being empty. PERSONAL DATA in and out: never logged.
 */
export function messageBodyOfLinearComment(markdown: string): string {
  const parts = partsOf(markdown);
  for (let budget = LINEAR_COMMENT_TEXT_MAX; budget > 0; budget = Math.floor(budget / 2)) {
    const kept = cut(parts, budget);
    const body = literalMarkdownOf(kept.truncated ? [...kept.parts, { type: 'text', value: `… ${LINEAR_COPY.truncatedComment}` }] : kept.parts);
    if (body.length > MAX_MARKDOWN_BODY) continue;
    return body.trim() === '' ? literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.emptyComment }]) : scrubbed(body);
  }
  return literalMarkdownOf([{ type: 'text', value: LINEAR_COPY.truncatedComment }]);
}
