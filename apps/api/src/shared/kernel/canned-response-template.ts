import { attachmentReferencesOf, mapMarkdownDocument, parseMessageMarkdown, toMessageMarkdown, toPlainText, visitMarkdownDocument } from '@tasuke/contracts/message-markdown';
import type { MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownList, MarkdownListItem } from '@tasuke/contracts/message-markdown';
import { checkMarkdownBody, documentOf } from './message-body.js';
import type { InlineReferences, MarkdownBodyRejection } from './message-body.js';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of a quick reply (ADR-0080 §4): the contact's first name (the ADR-0053 rule), the ticket number, the product's name and the display name of the
 * agent who inserts it (as in the signature, ADR-0048 §8). Nothing else: never the contact's e-mail, phone or full name (golden rule 7), the ticket's subject
 * (it may be internal, ADR-0039), the content of a message, anything of an escalation, nor the team's name (the picker shows where a reply comes from). Kept in
 * the kernel with the other template rules: canned-responses validates the text when it is saved and renders it when an agent inserts it.
 */
export const CANNED_RESPONSE_FIELDS: ReadonlySet<string> = new Set(['contact.firstName', 'ticket.number', 'product.name', 'agent.displayName']);

/**
 * ADR-0087 §1 (assumption A3): a quick reply is markdown of the closed subset, of up to 10,000 characters of the stored markdown, counted as the
 * acknowledgement's (code points of the trimmed NFC text). Twice the 5,000 characters of its plain text before, so that every text the migration escapes fits.
 */
export const MAX_CANNED_RESPONSE_LENGTH = 10_000;

export interface CannedResponseValues {
  /** Already passed through `contactFirstNameOf` (ADR-0053 §2): empty when the contact has no name. */
  readonly contactFirstName: string;
  readonly ticketNumber: string;
  readonly productName: string;
  readonly agentDisplayName: string;
}

/** A quick reply's text as it is saved: trimmed, NFC, at most 10,000 characters, every `{{ … }}` an allowed field; `null` when it is empty. */
export function parseCannedResponseTemplate(raw: string): Result<string | null, NoticeTemplateProblem> {
  return parseNoticeTemplate(raw, CANNED_RESPONSE_FIELDS, MAX_CANNED_RESPONSE_LENGTH);
}

/** Why the markdown of a quick reply is refused: a rule of the subset, a file it does not carry, a field where no text goes, or a field outside the set. */
export type CannedResponseMarkdownProblem = MarkdownBodyRejection | NoticeTemplateProblem | 'FIELD_IN_LINK_ADDRESS';

/** What a reader sees of an inline leaf as written: where a field of the template can stand. */
const literalOf = (node: MarkdownInline): string | undefined => {
  switch (node.type) {
    case 'text':
    case 'code':
      return node.value;
    case 'image':
      return node.alt;
    case 'file':
      return node.name;
    default:
      return undefined;
  }
};

/**
 * ADR-0087 §2, §6: the text of a quick reply (already through `parseCannedResponseTemplate`) is markdown of the subset whose every `attachment:` reference is one
 * of its own files (`attachmentIds`). A field stands only where text does (text, code, an image's alt, a file's name): never in a link's address, which is no
 * text and which an inserted value would break. The rule of fields holds on what a reader sees too, so an escaped brace cannot smuggle an unknown field in.
 * Answers the files the text shows inline (images) and names inline; whether each image is one a browser draws needs the files' rows: the caller's to check.
 */
export function checkCannedResponseMarkdown(text: string, attachmentIds: readonly string[]): Result<InlineReferences, CannedResponseMarkdownProblem> {
  const checked = checkMarkdownBody(text, attachmentIds);
  if (checked.isErr()) return checked;
  const { document, references } = checked.unwrap();
  let problem: CannedResponseMarkdownProblem | undefined;
  const fieldsOf = (literal: string): void => {
    const fields = parseNoticeTemplate(literal, CANNED_RESPONSE_FIELDS, Number.MAX_SAFE_INTEGER);
    if (fields.isErr()) problem ??= fields.unwrapErr();
  };
  visitMarkdownDocument(document, {
    inline: (node) => {
      if (node.type === 'link' && /\{\{|\}\}/.test(node.href)) problem ??= 'FIELD_IN_LINK_ADDRESS';
      const literal = literalOf(node);
      if (literal !== undefined) fieldsOf(literal);
    },
    codeBlock: fieldsOf,
  });
  return problem === undefined ? Ok(references) : Err(problem);
}

/** The copy in the ticket of a quick reply's file. */
export interface CannedResponseFileCopy {
  readonly id: string;
  /** The name of the file: what a reference shows when the template leaves its text to a field that is empty. */
  readonly fileName: string;
}

const isVisible = (nodes: readonly MarkdownInline[]): boolean => toPlainText({ blocks: [{ type: 'paragraph', children: nodes }] }, { linkAddresses: false }).trim() !== '';

/** What a filled inline run keeps: empty texts and code spans go, a mark left with nothing goes, and so does a line left with nothing. */
const withoutEmptied = (nodes: readonly MarkdownInline[]): MarkdownInline[] => {
  const lines: MarkdownInline[][] = [[]];
  for (const node of nodes) {
    if (node.type === 'break') lines.push([]);
    else if ((node.type === 'text' && node.value !== '') || (node.type === 'code' && node.value.trim() !== '') || node.type === 'image' || node.type === 'file') lines[lines.length - 1]?.push(node);
    else if ('children' in node) {
      const children = withoutEmptied(node.children);
      if (children.length > 0) lines[lines.length - 1]?.push({ ...node, children });
    }
  }
  return lines.filter(isVisible).flatMap((line, position) => (position === 0 ? line : [{ type: 'break' as const }, ...line]));
};

type InlineRun = (nodes: readonly MarkdownInline[]) => MarkdownInline[];

const listWithoutEmptied = (list: MarkdownList, run: InlineRun): MarkdownList | undefined => {
  const items = list.items.flatMap((item): MarkdownListItem[] => {
    const children = run(item.children);
    const nested = item.list === null ? undefined : listWithoutEmptied(item.list, run);
    return children.length === 0 && nested === undefined ? [] : [{ children, list: nested ?? null }];
  });
  return items.length === 0 ? undefined : { ...list, items };
};

const blocksWithoutEmptied = (blocks: readonly MarkdownBlock[], run: InlineRun = withoutEmptied): MarkdownBlock[] =>
  blocks.flatMap((block): MarkdownBlock[] => {
    switch (block.type) {
      case 'paragraph':
      case 'heading': {
        const children = run(block.children);
        return children.length === 0 ? [] : [{ ...block, children }];
      }
      case 'list': {
        const list = listWithoutEmptied(block, run);
        return list === undefined ? [] : [list];
      }
      case 'quote': {
        const children = blocksWithoutEmptied(block.children, run);
        return children.length === 0 ? [] : [{ type: 'quote', children }];
      }
      case 'codeBlock':
        return block.value.trim() === '' ? [] : [block];
    }
  });

const documentWithoutEmptied = (document: MarkdownDocument): MarkdownDocument => ({ blocks: blocksWithoutEmptied(document.blocks) });

/** A filled run with what taking a reference out leaves behind closed: neighbouring texts joined, one space at their seam, none at the edges of a line. */
const withoutGaps: InlineRun = (nodes) => {
  const joined: MarkdownInline[] = [];
  for (const node of withoutEmptied(nodes)) {
    const last = joined.at(-1);
    if (node.type === 'text' && last?.type === 'text') joined[joined.length - 1] = { type: 'text', value: last.value.endsWith(' ') ? last.value + node.value.replace(/^ +/, '') : last.value + node.value };
    else joined.push(node);
  }
  return joined.flatMap((node, position): MarkdownInline[] => {
    if (node.type !== 'text') return [node];
    const startsLine = position === 0 || joined[position - 1]?.type === 'break';
    const endsLine = position === joined.length - 1 || joined[position + 1]?.type === 'break';
    const started = startsLine ? node.value.replace(/^[ \t]+/, '') : node.value;
    const value = endsLine ? started.replace(/[ \t]+$/, '') : started;
    return value === '' ? [] : [{ type: 'text', value }];
  });
};

/**
 * ADR-0072 §8 (decision D1): a stored markdown body without its references to `attachmentIds`, the files whose retention ran out. An image goes with its alt as
 * a file goes with its name, whoever wrote it: the panel fills an alt from the file's base name, so it can hold that name, and no reader can tell one from the
 * other. Clients treat a file a body does not reference as listed under the message, which shows «Adjunto expirado» with its type and size from their own i18n,
 * so no word of that state is ever stored. What the reference leaves empty goes too (a mark, a line, a heading, a list item, a quote). A body that references
 * none of them comes back exactly as it is; `null` for one that does not parse (a broken store: there is no reference to find in it).
 */
export function withoutAttachmentReferences(markdown: string, attachmentIds: ReadonlySet<string>): string | null {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) return null;
  const { images, files } = attachmentReferencesOf(parsed.document);
  if (![...images, ...files].some((id) => attachmentIds.has(id))) return markdown;
  const rewritten = mapMarkdownDocument(parsed.document, {
    inline: (node): MarkdownInline => ((node.type === 'image' || node.type === 'file') && attachmentIds.has(node.attachmentId) ? { type: 'text', value: '' } : node),
  });
  return toMessageMarkdown({ blocks: blocksWithoutEmptied(rewritten.blocks, withoutGaps) });
}

/** The text of a picture when its own is empty: the name of its file without the extension, as the editor words an upload (ADR-0087 §8). */
const altOfFile = (fileName: string): string => fileName.replace(/\.[^.]+$/, '').trim() || fileName.trim();

/**
 * Renders a stored text (ADR-0080 §5 on insert, ADR-0087 §6) as markdown of the subset. Every field is filled in one pass with its value as LITERAL text: the
 * value goes into the document, never into the markdown, and the document is written back with every text escaped, so a name with `**` or `[` never formats
 * nor links. An empty value leaves no stray marks and always parses: a link left without words reads as its address, an image as the name of its file, a file
 * as its name; a code span, a mark, a line, a heading, a list item, a quote or a code block left with nothing goes. A text of nothing but empty fields is
 * empty. A reference to a file in `copies` (file id → its copy in the ticket) points at the copy. A reference to any other file (one that was not copied: held
 * back by the scanner, not allowed, gone, or a composer or a note that takes no files) would make the reply or the note be refused when it is sent, so it
 * becomes its text: an image its alt, a file its name.
 */
export function renderCannedResponse(template: string, values: CannedResponseValues, copies: ReadonlyMap<string, CannedResponseFileCopy> = new Map()): string {
  const byField = {
    'contact.firstName': values.contactFirstName,
    'ticket.number': values.ticketNumber,
    'product.name': values.productName,
    'agent.displayName': values.agentDisplayName,
  };
  const fill = (literal: string): string => renderNoticeTemplate(literal, byField);
  /** The words of a reference, or `fallback` for a copy whose own are empty; a reference left without any is no reference. */
  const wordsOf = (literal: string, fallback: (copy: CannedResponseFileCopy) => string, copy: CannedResponseFileCopy | undefined): string => {
    const words = fill(literal).trim();
    return words === '' && copy !== undefined ? fallback(copy) : words;
  };
  const rendered = mapMarkdownDocument(documentOf(template), {
    inline: (node): MarkdownInline => {
      switch (node.type) {
        case 'text':
        case 'code':
          return { ...node, value: fill(node.value) };
        case 'image': {
          const copy = copies.get(node.attachmentId);
          const alt = wordsOf(node.alt, (file) => altOfFile(file.fileName), copy);
          return copy === undefined || alt === '' ? { type: 'text', value: alt } : { ...node, attachmentId: copy.id, alt };
        }
        case 'file': {
          const copy = copies.get(node.attachmentId);
          const name = wordsOf(node.name, (file) => file.fileName.trim(), copy);
          return copy === undefined || name === '' ? { type: 'text', value: name } : { ...node, attachmentId: copy.id, name };
        }
        case 'link': {
          if (isVisible(node.children)) return node;
          return { ...node, children: [{ type: 'text', value: node.href.replace(/^mailto:/i, '') }] };
        }
        default:
          return node;
      }
    },
    codeBlock: fill,
  });
  return toMessageMarkdown(documentWithoutEmptied(rendered));
}
