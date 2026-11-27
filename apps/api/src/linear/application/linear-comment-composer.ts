import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import { LINEAR_COPY } from './linear-copy.js';
import { escaped, linked, oneLine, quoted } from './linear-markdown.js';
import type { LinearSyncedMessage } from './ports/linear-ticket-source.js';

/** The most characters (code points) of the name a comment is credited to: a name read beside a comment, never a paragraph. Linear documents no bound. */
export const LINEAR_COMMENT_AUTHOR_MAX = 100;

export interface LinearCommentComposition {
  /** The requester's or an agent's message: anybody else's (a rule's, an imported author's) never leaves, so it is never labelled or credited here. */
  readonly message: LinearSyncedMessage;
  /** The panel's address of the ticket; `undefined` when the installation has none (no links). */
  readonly ticketUrl: string | undefined;
}

/** What Tasuke asks Linear to post for a message. PERSONAL DATA (a name, a message, file names): never in a log or a span. */
export interface LinearCommentDraft {
  /** Markdown. */
  readonly body: string;
  /** `CommentCreateInput.createAsUser`: Linear shows «<name> (via Tasuke Desk)». */
  readonly createAsUser: string;
}

const labelOf = ({ visibility, author }: LinearSyncedMessage): string => {
  if (visibility === 'INTERNAL') return LINEAR_COPY.internalNote;
  return author === 'CUSTOMER' ? LINEAR_COPY.customerMessage : LINEAR_COPY.agentReply;
};

/**
 * ADR-0124 §4: a message of the ticket as a comment of its issue. The first line says what it is (a message of the customer, a reply to the customer, or an
 * internal note, so a note is never read as something the customer saw: golden rule 2); then the text as a quote, the file names of its attachments each
 * linked to the ticket in the panel (a file never leaves, golden rule 7) and the link to the ticket. The comment is credited to its author's display name.
 *
 * Golden rule 7, ADR-0070 §6: every text goes through the ticket's redaction (`message.redact`), so the requester's e-mail never reaches Linear even where a
 * person wrote it (a name that is the address, a text, a file name). What people wrote is escaped: it is text in Linear, never markdown. A panel message is
 * sent as its plain text, as the Slack mirror does (ADR-0087 §9): its marks are not translated into Linear's.
 */
export function composeLinearComment({ message, ticketUrl }: LinearCommentComposition): LinearCommentDraft {
  // A fault, not an outcome: the use case filters these out first (its `isSynced`); the type says so, this guards a caller the type does not reach.
  if ((message.author as string) !== 'CUSTOMER' && (message.author as string) !== 'AGENT') throw new Error('A message of anybody else than the requester or an agent never leaves for Linear');
  const { redact } = message;
  const lines = [`**${labelOf(message)}**`];
  const text = redact(message.text);
  if (text.trim() !== '') lines.push('', quoted(text, message.truncated));
  if (message.attachmentNames.length > 0) lines.push('', `**${LINEAR_COPY.attachments}:** ${message.attachmentNames.map((name) => linked(escaped(oneLine(redact(name))), ticketUrl)).join(', ')}`);
  if (ticketUrl !== undefined) lines.push('', `[${LINEAR_COPY.openTicket}](${ticketUrl})`);

  const name = oneLine(redact(message.authorName));
  const fallback = message.author === 'CUSTOMER' ? LINEAR_COPY.customer : LINEAR_COPY.agent;
  return { body: lines.join('\n'), createAsUser: cutToCodePoints(name === '' ? fallback : name, LINEAR_COMMENT_AUTHOR_MAX).text };
}
