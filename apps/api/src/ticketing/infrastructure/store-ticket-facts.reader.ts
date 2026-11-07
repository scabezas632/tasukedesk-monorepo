import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../../products/domain/status-catalog.repository.js';
import type { TopicTreeRepository } from '../../products/domain/topic-tree.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { CUSTOMER_EMAIL_MARK, withoutAddresses } from '../application/customer-address-redaction.js';
import type { AgentDirectory } from '../application/ports/agent.directory.js';
import type { TicketFacts, TicketFactsReader } from '../application/ports/ticket-facts.reader.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

export interface TicketFactsSources {
  readonly tickets: Pick<TicketRepository, 'findById' | 'findByNumber'>;
  readonly products: Pick<ProductRepository, 'findById'>;
  readonly statuses: Pick<StatusCatalogRepository, 'findByProduct'>;
  readonly topics: Pick<TopicTreeRepository, 'findByProduct'>;
  readonly companies: Pick<CompanyRepository, 'findById'>;
  readonly contacts: Pick<ContactRepository, 'findById'>;
  readonly agents: AgentDirectory;
}

/** ADR-0070 §6: the exact e-mails of the contact replaced by the constant mark of the tools (they answer an assistant, not a person's locale). */
const redacted = (text: string, addresses: readonly string[]): string => withoutAddresses(text, addresses, CUSTOMER_EMAIL_MARK);

const nameOr = (found: Option<string> | undefined): string | null => (found !== undefined && found.isSome() ? found.unwrap() : null);

/**
 * `TicketFactsReader` over the stores of the ticketing, products and contacts contexts and the identity context's agent names, in the organization of the
 * request. The contact's e-mail (as the ticket kept it and as the contact has it now) is read only to replace it in the working subject: it never leaves here.
 * Contacts keep no phone number, so there is none to replace.
 */
export class StoreTicketFacts implements TicketFactsReader {
  constructor(private readonly sources: TicketFactsSources) {}

  async idOfNumber(number: string): Promise<Option<string>> {
    const found = await this.sources.tickets.findByNumber(number);
    return found.isSome() ? Some(found.unwrap().id) : None;
  }

  async factsOf(ticketId: string): Promise<Option<TicketFacts>> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone()) return None;
    const ticket = found.unwrap().toSnapshot();
    const [productName, companyName, statusName, topicName, assigneeName, addresses] = await Promise.all([
      this.productNameOf(ticket.productId),
      this.companyNameOf(ticket.contact.companyId),
      this.statusNameOf(ticket),
      this.topicNameOf(ticket.productId, ticket.topicId),
      ticket.assigneeId === null ? Promise.resolve(null) : this.sources.agents.displayNameOf(ticket.assigneeId).then(nameOr),
      this.addressesOf(ticket),
    ]);
    return Some({
      ticketId: ticket.id,
      number: ticket.number,
      productName,
      subject: ticket.subject === null ? null : redacted(ticket.subject, addresses),
      // Golden rule 7: a sender may set the name to the address itself (`From: "ana@cliente.cl" <ana@cliente.cl>`), and a company is named by a person.
      contactName: redacted(ticket.contact.displayName, addresses),
      companyName: companyName === null ? null : redacted(companyName, addresses),
      statusName,
      topicName,
      assigneeName,
    });
  }

  private async productNameOf(productId: string | null): Promise<string | null> {
    if (productId === null) return null;
    const found = await this.sources.products.findById(productId);
    return found.isSome() ? found.unwrap().toSnapshot().name : null;
  }

  private async companyNameOf(companyId: string | null): Promise<string | null> {
    if (companyId === null) return null;
    const found = await this.sources.companies.findById(companyId);
    return found.isSome() ? found.unwrap().toSnapshot().name : null;
  }

  private async statusNameOf(ticket: TicketSnapshot): Promise<string | null> {
    const place = ticket.state.type === 'PRODUCT' ? ticket.state : ticket.state.type === 'DISCARDED' ? ticket.state.previous : null;
    if (place === null || ticket.productId === null) return null;
    const catalog = await this.sources.statuses.findByProduct(ticket.productId);
    if (catalog.isNone()) return null;
    return catalog.unwrap().toSnapshot().statuses.find((status) => status.id === place.statusId)?.name ?? null;
  }

  private async topicNameOf(productId: string | null, topicId: string | null): Promise<string | null> {
    if (productId === null || topicId === null) return null;
    const tree = await this.sources.topics.findByProduct(productId);
    if (tree.isNone()) return null;
    return tree.unwrap().toSnapshot().topics.find((topic) => topic.id === topicId)?.name ?? null;
  }

  private async addressesOf(ticket: TicketSnapshot): Promise<readonly string[]> {
    const contact = await this.sources.contacts.findById(ticket.contactId);
    return contact.isSome() ? [ticket.contact.email, contact.unwrap().toSnapshot().email] : [ticket.contact.email];
  }
}
