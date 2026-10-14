import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { EscalationRepository } from '../../escalations/domain/escalation.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { AgentDirectory } from '../../ticketing/application/ports/agent.directory.js';
import type { MessageRepository } from '../../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../../ticketing/domain/ticket.repository.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { EscalationNoteDigest, MessageDigest, TicketDigest, TicketDigests } from '../application/ports/slack-threads.js';

export interface TicketDigestSources {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly products: ProductRepository;
  readonly companies: CompanyRepository;
  readonly agents: AgentDirectory;
  readonly escalations: Pick<EscalationRepository, 'findById'>;
}

/**
 * `TicketDigests` over the stores of the ticketing, products and contacts contexts and the identity context's agent names: what a thread may say, read in
 * the organization of the task. The contact's e-mail is never read out of the snapshot (golden rule 7); a name that cannot be found is left out.
 */
export class StoreTicketDigests implements TicketDigests {
  constructor(private readonly sources: TicketDigestSources) {}

  async ticketOf(ticketId: string): Promise<TicketDigest | undefined> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone()) return undefined;
    const ticket = found.unwrap().toSnapshot();
    const product = ticket.productId === null ? undefined : await this.sources.products.findById(ticket.productId);
    const company = ticket.contact.companyId === null ? undefined : await this.sources.companies.findById(ticket.contact.companyId);
    const assignee = ticket.assigneeId === null ? undefined : await this.sources.agents.displayNameOf(ticket.assigneeId);
    const statusCategory: StatusCategory | null = ticket.state.type === 'PRODUCT' ? ticket.state.statusCategory : null;
    return {
      id: ticket.id,
      number: ticket.number,
      productId: ticket.productId,
      productName: product?.isSome() === true ? product.unwrap().toSnapshot().name : null,
      subject: ticket.subject ?? (ticket.excerpt === '' ? null : ticket.excerpt),
      contactName: ticket.contact.displayName,
      companyName: company?.isSome() === true ? company.unwrap().toSnapshot().name : null,
      assigneeName: assignee?.isSome() === true ? assignee.unwrap() : null,
      statusCategory,
    };
  }

  async escalationNoteOf(escalationId: string, noteId: string): Promise<EscalationNoteDigest | undefined> {
    const found = await this.sources.escalations.findById(escalationId);
    if (found.isNone()) return undefined;
    const escalation = found.unwrap();
    const note = escalation.toSnapshot().notes.find((candidate) => candidate.id === noteId);
    if (note === undefined) return undefined;
    const name = await this.sources.agents.displayNameOf(note.authorId);
    return { ticketIds: escalation.ticketIds, authorName: name.isSome() ? name.unwrap() : null, body: note.body };
  }

  async messageOf(messageId: string): Promise<MessageDigest | undefined> {
    const found = await this.sources.messages.findById(messageId);
    if (found.isNone()) return undefined;
    const message = found.unwrap().toSnapshot();
    let authorName: string | null;
    if (message.author.type === 'AGENT') {
      const name = await this.sources.agents.displayNameOf(message.author.id);
      authorName = name.isSome() ? name.unwrap() : null;
    } else {
      const ticket = await this.sources.tickets.findById(message.ticketId);
      authorName = ticket.isSome() && ticket.unwrap().contactId === message.author.id ? ticket.unwrap().toSnapshot().contact.displayName : null;
    }
    return {
      ticketId: message.ticketId,
      visibility: message.visibility,
      author: message.author.type === 'AGENT' ? 'AGENT' : 'CUSTOMER',
      authorName,
      body: message.body,
      attachments: message.attachmentIds.length,
    };
  }
}
