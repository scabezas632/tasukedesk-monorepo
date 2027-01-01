import type { CompanyRepository } from '../../contacts/domain/company.repository.js';
import type { ContactRepository } from '../../contacts/domain/contact.repository.js';
import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../../products/domain/status-catalog.repository.js';
import type { TopicTreeRepository } from '../../products/domain/topic-tree.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { CUSTOMER_EMAIL_MARK } from '../application/customer-address-redaction.js';
import type { AgentDirectory } from '../application/ports/agent.directory.js';
import type { GroupLabelKeys, GroupLabels, TicketFacts, TicketFactsReader } from '../application/ports/ticket-facts.reader.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { StoreTicketTexts } from './store-ticket-texts.js';

export interface TicketFactsSources {
  readonly tickets: Pick<TicketRepository, 'findById' | 'findByNumber'>;
  readonly products: Pick<ProductRepository, 'findById'>;
  readonly statuses: Pick<StatusCatalogRepository, 'findByProduct'>;
  readonly topics: Pick<TopicTreeRepository, 'findByProduct'>;
  readonly companies: Pick<CompanyRepository, 'findById'>;
  readonly contacts: Pick<ContactRepository, 'findById'>;
  readonly agents: AgentDirectory;
}

const nameOr = (found: Option<string> | undefined): string | null => (found !== undefined && found.isSome() ? found.unwrap() : null);

/**
 * `TicketFactsReader` over the stores of the ticketing, products and contacts contexts and the identity context's agent names, in the organization of the
 * request. The texts a person wrote go through the shared reader (`StoreTicketTexts`, ADR-0104 §4): the contact's exact e-mails replaced by the constant mark
 * of the tools (ADR-0070 §6; they answer an assistant, not a person's locale). The address never leaves here. A ticket whose data are frozen is not found
 * (ADR-0191 §5).
 */
export class StoreTicketFacts implements TicketFactsReader {
  private readonly texts: StoreTicketTexts;

  constructor(private readonly sources: TicketFactsSources) {
    this.texts = new StoreTicketTexts(sources);
  }

  async idOfNumber(number: string): Promise<Option<string>> {
    const found = await this.sources.tickets.findByNumber(number);
    return found.isSome() && !found.unwrap().frozen ? Some(found.unwrap().id) : None;
  }

  async factsOf(ticketId: string): Promise<Option<TicketFacts>> {
    const found = await this.sources.tickets.findById(ticketId);
    if (found.isNone() || found.unwrap().frozen) return None;
    const ticket = found.unwrap().toSnapshot();
    const [productName, companyName, statusName, topicName, assigneeName, { redact }] = await Promise.all([
      this.productNameOf(ticket.productId),
      this.companyNameOf(ticket.contact.companyId),
      this.statusNameOf(ticket),
      this.topicNameOf(ticket.productId, ticket.topicId),
      ticket.assigneeId === null ? Promise.resolve(null) : this.sources.agents.displayNameOf(ticket.assigneeId).then(nameOr),
      this.texts.redactionOfTickets([ticket], CUSTOMER_EMAIL_MARK),
    ]);
    return Some({
      ticketId: ticket.id,
      number: ticket.number,
      productName,
      subject: ticket.subject === null ? null : redact(ticket.subject),
      // Golden rule 7: a sender may set the name to the address itself (`From: "ana@cliente.cl" <ana@cliente.cl>`), and a company is named by a person.
      contactName: redact(ticket.contact.displayName),
      companyName: companyName === null ? null : redact(companyName),
      statusName,
      topicName,
      assigneeName,
    });
  }

  /**
   * ADR-0128 §3: the names of the groups of a count, from the same sources as `factsOf` (products, status catalogs, topic trees, agents), each catalog read once per
   * product. A name that cannot be found is left out, so its label is `null`; a status or a topic is named in the catalog of the product it was asked with only.
   */
  async labelsOf(keys: GroupLabelKeys): Promise<GroupLabels> {
    const statusProducts = [...new Set((keys.statuses ?? []).map((s) => s.productId))];
    const topicProducts = [...new Set((keys.topics ?? []).map((t) => t.productId))];
    const [products, catalogs, trees, agents] = await Promise.all([
      Promise.all([...new Set(keys.productIds ?? [])].map(async (id) => [id, await this.sources.products.findById(id)] as const)),
      Promise.all(statusProducts.map(async (id) => [id, await this.sources.statuses.findByProduct(id)] as const)),
      Promise.all(topicProducts.map(async (id) => [id, await this.sources.topics.findByProduct(id)] as const)),
      Promise.all([...new Set(keys.agentIds ?? [])].map(async (id) => [id, await this.sources.agents.displayNameOf(id)] as const)),
    ]);
    const statuses = new Map<string, string>();
    for (const { productId, statusId } of keys.statuses ?? []) {
      const catalog = catalogs.find(([id]) => id === productId)?.[1];
      const name = catalog?.isSome() === true ? catalog.unwrap().toSnapshot().statuses.find((status) => status.id === statusId)?.name : undefined;
      if (name !== undefined) statuses.set(statusId, name);
    }
    const topics = new Map<string, string>();
    for (const { productId, topicId } of keys.topics ?? []) {
      const tree = trees.find(([id]) => id === productId)?.[1];
      const name = tree?.isSome() === true ? tree.unwrap().toSnapshot().topics.find((topic) => topic.id === topicId)?.name : undefined;
      if (name !== undefined) topics.set(topicId, name);
    }
    return {
      products: new Map(products.flatMap(([id, found]) => (found.isSome() ? [[id, { prefix: found.unwrap().toSnapshot().prefix, name: found.unwrap().toSnapshot().name }] as const] : []))),
      statuses,
      topics,
      agents: new Map(agents.flatMap(([id, name]) => (name.isSome() ? [[id, name.unwrap()] as const] : []))),
    };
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
}
