import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { Ok } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyTagDirectory } from './ports/company-tag.directory.js';
import type { CompanyTicketPosition, TicketCompanyTagsStore } from './ports/ticket-company-tags.store.js';

/** How many tickets of a company are read per page of the walk. */
const WALK_PAGE = 100;
/** How many times one run walks a company whose tags keep changing before it hands over to the next run of its task. */
const MAX_WALKS = 3;

/** ADR-0091 §4: the scheduler task that walks the tickets of a company in a product. It runs outside any transaction, so that each page has one of its own. */
export const REFRESH_COMPANY_TAGS_TASK = 'ticketing.refresh-company-tags';

/**
 * One task per company and product pending or running at a time: another change while it waits is covered by it, since it reads the tags when it runs; one while it runs
 * is caught by its final read or, past that read, by the follow-up (`refreshCompanyTagsFollowUpOf`). Ids only.
 */
export const refreshCompanyTagsTaskOf = (productId: string, companyId: string, runAt: Date): ScheduleTask => ({
  type: REFRESH_COMPANY_TAGS_TASK,
  payload: { productId, companyId },
  runAt,
  dedupeKey: `${REFRESH_COMPANY_TAGS_TASK}:${productId}:${companyId}`,
});

/** The follow-up of the company's task: it never walks, it hands over to a fresh task once the running one is gone. */
export const REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK = 'ticketing.refresh-company-tags-follow-up';

/** Scheduled when the company's task is already there, maybe past its last read of the tags, where a change would be deduplicated against it and lost. At most one per company and product. Ids only. */
export const refreshCompanyTagsFollowUpOf = (productId: string, companyId: string, runAt: Date): ScheduleTask => ({
  type: REFRESH_COMPANY_TAGS_FOLLOW_UP_TASK,
  payload: { productId, companyId },
  runAt,
  dedupeKey: `${REFRESH_COMPANY_TAGS_TASK}:${productId}:${companyId}:follow-up`,
});

const sameTags = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * ADR-0091 §4: keeps the inbox's read field `companyTagIds` of each ticket equal to the tags its company has NOW in its product. It never uses the set an event carried:
 * each run reads the current tags inside its unit of work, so a repeated, late or out-of-order event converges on what the store holds.
 *
 * - `ofCompany` (a change of a company's tags in a product, from a scheduler task): every ticket of that company in that product, CLOSED and discarded included (the field
 *   mirrors the company, it is not the ticket's history), walked by pages of ids, each page in a transaction of its own: a write conflict re-runs that page only, and no walk
 *   nears MongoDB's 60-second limit of a transaction. It must not run inside another unit of work (the inbox's, say): a nested one joins, and the pages would be one again.
 * - `ofTicket` (a ticket that changed company, was opened, imported or triaged): that ticket, from its product and company now; none of either empties it.
 *
 * Why the two never leave a stale set (the race of a company tag change and a ticket that changes company): each write is conditional on the product and the company
 * the run read, and modifies the document even with the same set; the run reads the tags and writes in ONE transaction with snapshot isolation. So two runs that write
 * one ticket conflict and the later one is re-run on the newer state (the driver re-runs a transaction on a write conflict), and the run of the LAST change of a
 * ticket's inputs (its company, its product, or its company's tags) starts after that change committed, so it reads it. Each page of a walk holds to this on its own;
 * pages that saw an older set than the last are made good by the final read of the tags, which walks the company again when they changed.
 *
 * Safe to retry: a failed run keeps the pages it committed, and the next one walks from the first page and writes the set in force on each. No position is stored, because
 * a page already written costs a write and nothing else. Every read and write goes through the tenant of the task.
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

  /**
   * Every ticket of the company in the product, then the tags once more: when the walk saw more than one set, or they changed after its last page, it walks again. `complete`
   * is false when they kept changing past `MAX_WALKS`, so the task runs again rather than report a success it did not reach. Logs ids and the count only (golden rule 7).
   */
  async ofCompany(productId: string, companyId: string): Promise<{ readonly complete: boolean }> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return { complete: true };
    let written = 0;
    for (let walk = 0; walk < MAX_WALKS; walk += 1) {
      const pass = await this.walk(product, company);
      written += pass.written;
      const current = (await this.unitOfWork.run(async () => Ok(await this.companyTags.tagsOf(product, company)))).unwrap();
      if (pass.tagIds !== undefined && sameTags(pass.tagIds, current)) {
        this.logger.info('ticket_company_tags_refreshed', { productId: product, companyId: company, written });
        return { complete: true };
      }
    }
    this.logger.info('ticket_company_tags_refresh_unfinished', { productId: product, companyId: company, written });
    return { complete: false };
  }

  /** One walk, one transaction per page. A conflict re-runs that page from the same position. `tagIds` is the set every page wrote, `undefined` when they saw more than one. */
  private async walk(product: string, company: string): Promise<{ readonly written: number; readonly tagIds: readonly string[] | undefined }> {
    let written = 0;
    let seen: readonly string[] | undefined;
    let uniform = true;
    let after: CompanyTicketPosition | undefined;
    for (;;) {
      const position = after;
      const page = (
        await this.unitOfWork.run(async () => {
          const tagIds = await this.companyTags.tagsOf(product, company);
          const found = await this.tickets.ticketsOf(product, company, this.pageSize, position);
          const count = found.length === 0 ? 0 : await this.tickets.write(found.map((ticket) => ticket.id), { productId: product, companyId: company }, tagIds);
          return Ok({ tagIds, found, count });
        })
      ).unwrap();
      written += page.count;
      if (seen !== undefined && !sameTags(seen, page.tagIds)) uniform = false;
      seen = page.tagIds;
      if (page.found.length < this.pageSize) return { written, tagIds: uniform ? seen : undefined };
      after = page.found[page.found.length - 1];
    }
  }
}
