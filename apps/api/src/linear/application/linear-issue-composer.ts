import { cutToCodePoints } from '../../shared/kernel/text-cut.js';
import { LINEAR_COPY } from './linear-copy.js';
import { escaped, linked, oneLine, quoted } from './linear-markdown.js';
import type { LinearTicketContent } from './ports/linear-ticket-source.js';

/** The most characters (code points) of an issue's title: a ticket number and a subject read in a list, never a whole paragraph. */
export const LINEAR_ISSUE_TITLE_MAX = 255;

export interface LinearIssueComposition {
  readonly content: LinearTicketContent;
  /** The panel's address of the ticket; `undefined` when the installation has none (no link, no attachment). */
  readonly ticketUrl: string | undefined;
  /** ADR-0124 §2, §4: the product's «public messages» switch. Off: the description holds the summary and the link only. */
  readonly includeFirstMessage: boolean;
}

/** A link attachment of Linear (`attachmentCreate`): pinned on the side of the issue, one per issue and URL. */
export interface LinearIssueLink {
  readonly url: string;
  readonly title: string;
  readonly subtitle: string;
}

/** What Tasuke asks Linear to create for a ticket. PERSONAL DATA (a subject, a name, a message): never in a log or a span. */
export interface LinearIssueDraft {
  readonly title: string;
  /** Markdown. */
  readonly description: string;
  readonly link: LinearIssueLink | null;
}

/** The ticket's number and subject; the number alone is also what an issue keeps once its ticket is removed (ADR-0191 §7). */
export const linearIssueTitle = (number: string, subject: string): string => cutToCodePoints(subject === '' ? number : `${number} ${subject}`, LINEAR_ISSUE_TITLE_MAX).text;

/**
 * ADR-0124 §2: the issue of a ticket. The title is the ticket's number and subject; the description names the ticket (linked to the panel), its subject, its
 * product and its requester by display name, and, only with the product's public messages switch on, the first public message with the file names of its
 * attachments, each linked to the ticket in the panel (a file never leaves, golden rule 7). The link goes as a Linear attachment too.
 *
 * Golden rule 7, ADR-0070 §6: every text goes through the ticket's redaction (`content.redact`), so the requester's e-mail never reaches Linear even where a
 * person wrote it (a display name that is the address, a subject, a message, a file name). What people wrote is escaped: it is text in Linear, never markdown.
 */
export function composeLinearIssue({ content, ticketUrl, includeFirstMessage }: LinearIssueComposition): LinearIssueDraft {
  const { redact } = content;
  const number = oneLine(redact(content.number));
  const subject = content.subject === null ? '' : oneLine(redact(content.subject));
  const product = oneLine(redact(content.productName));
  const requester = oneLine(redact(content.requesterName));

  const lines = [
    `**Ticket:** ${linked(escaped(number), ticketUrl)}`,
    ...(subject === '' ? [] : [`**Asunto:** ${escaped(subject)}`]),
    `**Producto:** ${escaped(product)}`,
    `**Solicitante:** ${escaped(requester)}`,
  ];
  const message = includeFirstMessage ? content.firstMessage : null;
  if (message !== null) {
    lines.push('', '### Primer mensaje', '', quoted(redact(message.text), message.truncated));
    if (message.attachmentNames.length > 0) lines.push('', `**${LINEAR_COPY.attachments}:** ${message.attachmentNames.map((name) => linked(escaped(oneLine(redact(name))), ticketUrl)).join(', ')}`);
  }
  if (ticketUrl !== undefined) lines.push('', `[${LINEAR_COPY.openTicket}](${ticketUrl})`);

  return {
    title: linearIssueTitle(number, subject),
    description: lines.join('\n'),
    link: ticketUrl === undefined ? null : { url: ticketUrl, title: `${number} en Tasuke Desk`, subtitle: product },
  };
}
