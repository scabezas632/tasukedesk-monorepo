import type { McpClientId } from '../../installation/application/mcp-client.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../shared/kernel/mcp-content.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentTicketView, AttachmentView, GetTicketQuery, TicketRead } from '../../ticketing/application/get-ticket.js';
import { isDeliveredMessage } from '../../ticketing/application/get-ticket-conversation.js';
import type { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';
import type { MessageVisibility } from '../../ticketing/domain/ticket-vocabulary.js';
import { MCP_ATTACHMENTS_SCOPE, MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE } from '../domain/mcp-oauth-clients.js';
import type { McpContentAccess } from './mcp-content-access.js';

/** ADR-0157 §2: the kind and the OAuth scope that read the text of a message of each visibility; the files of a message need the same ones. */
const MESSAGE_KINDS: Readonly<Record<MessageVisibility, { readonly kind: McpContentKind; readonly scope: string }>> = {
  PUBLIC: { kind: 'conversation', scope: MCP_CONVERSATION_SCOPE },
  INTERNAL: { kind: 'internalNotes', scope: MCP_INTERNAL_NOTES_SCOPE },
};

export interface McpAttachmentAccessQuery {
  readonly actor: ActorRef;
  readonly client: McpClientId;
  /** The scopes of the OAuth token; absent where there is no token (the re-check of a download link), where the keys alone decide. */
  readonly scopes?: readonly string[] | undefined;
  readonly ticketId: string;
  readonly attachmentId: string;
}

/** What a granted check knows, for the tool to go on with: the file as the agent reads it, the ticket and the visibility of its message. */
export interface McpAttachmentGrant {
  readonly ticketId: string;
  readonly productId: string;
  readonly visibility: MessageVisibility;
  readonly file: AttachmentView;
}

export interface McpAttachmentAccessDeps {
  /** `GetTicket`: the panel's own read, which decides whether the agent may see the ticket and what each message holds. */
  readonly tickets: { readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> };
  readonly access: Pick<McpContentAccess, 'kindsFor'>;
}

type ViewMessage = AgentTicketView['messages'][number];

/**
 * ADR-0157 §2, the one check of `get_attachment` and of the re-check of a download link: an attachment leaves only when ALL hold, read now:
 * 1. the actor is an agent, through an OAuth client (never Slackbot), and reads the ticket as the panel does;
 * 2. the file is one of a message of that ticket that the client may already read as text, never one in no message (a `FILE` field's, an internal request's);
 * 3. the client's permission and the product's switch of `attachments` are on for the ticket's product;
 * 4. the same two keys of the message's kind are on: `conversation` for a PUBLIC message, `internalNotes` for an INTERNAL one;
 * 5. through a token, its scopes `mcp:attachments` and the message kind's.
 * Any failure answers `undefined`, so the callers answer the same fixed "not found" and never tell which key failed. The antivirus (409) and the retention (410)
 * are `OpenAttachment`'s, which the tool and the download ask afterwards.
 */
export class McpAttachmentAccess {
  constructor(private readonly deps: McpAttachmentAccessDeps) {}

  async check(query: McpAttachmentAccessQuery): Promise<McpAttachmentGrant | undefined> {
    const { actor, client, scopes } = query;
    if (actor.type !== 'AGENT' || client === 'slackbot') return undefined;
    if (scopes !== undefined && !scopes.includes(MCP_ATTACHMENTS_SCOPE)) return undefined;
    const read = await this.deps.tickets.readWithThread({ actor, ticketId: query.ticketId });
    if (read.isErr()) return undefined;
    const { view } = read.unwrap();
    if (view.viewer !== 'AGENT') return undefined;

    const found = this.messageOf(view.messages, query.attachmentId);
    if (found === undefined) return undefined;
    const { message, file } = found;
    const needed = MESSAGE_KINDS[message.visibility];
    if (scopes !== undefined && !scopes.includes(needed.scope)) return undefined;
    const kinds = await this.deps.access.kindsFor(client, view.productId);
    if (!kinds.includes('attachments') || !kinds.includes(needed.kind)) return undefined;
    return { ticketId: view.id, productId: view.productId, visibility: message.visibility, file };
  }

  /** The message of the ticket that holds the file, only one the conversation would hand over (a reply not delivered yet is not part of it). */
  private messageOf(messages: readonly ViewMessage[], attachmentId: string): { readonly message: ViewMessage; readonly file: AttachmentView } | undefined {
    for (const message of messages) {
      if (!isDeliveredMessage(message)) continue;
      const file = message.attachments.find((candidate) => candidate.id === attachmentId);
      if (file !== undefined) return { message, file };
    }
    return undefined;
  }
}
