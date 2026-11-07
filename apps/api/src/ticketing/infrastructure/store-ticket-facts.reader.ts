import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../../products/domain/status-catalog.repository.js';
import type { TopicTreeRepository } from '../../products/domain/topic-tree.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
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

/** ADR-0070 §6: what stands for the customer's e-mail in a text that leaves the panel. A constant: the tools answer an assistant, not a person's locale. */
export const CUSTOMER_EMAIL_MARK = "[customer's e-mail]";

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * ADR-0070 §6: the EXACT addresses given (any letter case) replaced by the mark, the longest first so no piece of a longer one is left behind. No generic
 * pattern: another address a person wrote (a support address) is legitimate data and stays.
 */
function withoutAddresses(text: string, addresses: readonly string[]): string {
  const wanted = addresses.filter((address) => address.trim() !== '');
  if (wanted.length === 0) return text;
  const pattern = new RegExp([...wanted].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'giu');
  return text.replace(pattern, () => CUSTOMER_EMAIL_MARK);
}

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
      subject: ticket.subject === null ? null : withoutAddresses(ticket.subject, addresses),
      contactName: ticket.contact.displayName,
      companyName,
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
