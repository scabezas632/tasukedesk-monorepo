import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { Ok } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyTagDirectory } from './ports/company-tag.directory.js';
import type { CompanyTicketPosition, TicketCompanyTagsStore } from './ports/ticket-company-tags.store.js';

/** How many tickets of a company are read per page of the walk. */
const WALK_PAGE = 100;

/**
 * ADR-0091 §4: keeps the inbox's read field `companyTagIds` of each ticket equal to the tags its company has NOW in its product. It never uses the set an event carried:
 * each run reads the current tags inside its unit of work, so a repeated, late or out-of-order event converges on what the store holds.
 *
 * - `ofCompany` (a change of a company's tags in a product): every ticket of that company in that product, CLOSED and discarded included (the field mirrors the
 *   company, it is not the ticket's history), walked by pages of ids.
 * - `ofTicket` (a ticket that changed company, was opened, imported or triaged): that ticket, from its product and company now; none of either empties it.
 *
 * Why the two never leave a stale set (the race of a company tag change and a ticket that changes company): each write is conditional on the product and the company
 * the run read, and modifies the document even with the same set; the run reads the tags and writes in ONE transaction with snapshot isolation. So two runs that write
 * one ticket conflict and the later one is re-run on the newer state (the driver re-runs a transaction on a write conflict), and the run of the LAST change of a
 * ticket's inputs (its company, its product, or its company's tags) starts after that change committed, so it reads it.
 */
export class RefreshTicketCompanyTags {
  constructor(
    private readonly tickets: TicketCompanyTagsStore,
    private readonly companyTags: CompanyTagDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly logger: AppLogger,
    private readonly pageSize: number = WALK_PAGE,
  ) {}

  /** One ticket, from its product and company now. A ticket that does not exist, or a value that is not an id, changes nothing. */
  async ofTicket(ticketId: string): Promise<void> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return;
    await this.unitOfWork.run(async () => {
      const found = await this.tickets.stateOf(id);
      if (found.isNone()) return Ok(undefined);
      const { productId, companyId, companyTagIds } = found.unwrap();
      if (productId === null || companyId === null) {
        // No company (or no product yet): no tags, whatever any company holds. Nothing to write for a ticket that has none, the common case of a ticket opened.
        if (companyTagIds.length > 0) await this.tickets.write([id], { productId, companyId }, []);
        return Ok(undefined);
      }
      await this.tickets.write([id], { productId, companyId }, await this.companyTags.tagsOf(productId, companyId));
      return Ok(undefined);
    });
  }

  /** Every ticket of the company in the product. Logs ids and the count only (golden rule 7). */
  async ofCompany(productId: string, companyId: string): Promise<void> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return;
    let written = 0;
    await this.unitOfWork.run(async () => {
      written = 0; // a re-run after a write conflict starts again
      const tagIds = await this.companyTags.tagsOf(product, company);
      let after: CompanyTicketPosition | undefined;
      for (;;) {
        const page = await this.tickets.ticketsOf(product, company, this.pageSize, after);
        if (page.length > 0) written += await this.tickets.write(page.map((ticket) => ticket.id), { productId: product, companyId: company }, tagIds);
        if (page.length < this.pageSize) break;
        after = page[page.length - 1];
      }
      return Ok(undefined);
    });
    this.logger.info('ticket_company_tags_refreshed', { productId: product, companyId: company, written });
  }
}
