import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import type { CustomFieldFilterNeedsProductError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import type { TicketListFilterQuery, TicketListFilters } from './ticket-list-filters.js';

/** ADR-0064 §3: a column of the board counts up to this many tickets; past it the panel shows «1000+». */
export const STATUS_COUNT_CAP = 1000;
/** The most statuses one request counts: a board has a column per status of one product. */
export const MAX_COUNTED_STATUSES = 50;

/** The filters of the list without one status (each count is one), with the product required: a board is of one product. */
export interface CountTicketsByStatusQuery extends Omit<TicketListFilterQuery, 'statusId' | 'productId'> {
  /** An agent, authenticated with a Tasuke access token, like the list. */
  readonly actor: ActorRef;
  readonly productId: string;
  /** The statuses to count; every status of the product (archived ones included) when it is not given. */
  readonly statusIds?: readonly string[];
}

export interface TicketStatusCount {
  readonly statusId: string;
  /** At most `STATUS_COUNT_CAP`. */
  readonly count: number;
  /** The count reached the cap: there may be more. */
  readonly capped: boolean;
}

export type CountTicketsByStatusError = TicketListNotAllowedError | InvalidTicketQueryError | CustomFieldFilterNeedsProductError;

/**
 * ADR-0064 §5: how many tickets of each status the agent's list would show with the same filters: the totals of the columns of the board. The scope and the filters are
 * the LIST's (`TicketListFilters`), resolved the same way and applied in the query, so an agent never counts a ticket they could not list. One capped count per status,
 * in parallel; the answer carries no data of any ticket. It writes nothing.
 */
export class CountTicketsByStatus {
  constructor(
    private readonly reader: TicketListReader,
    private readonly filters: TicketListFilters,
    /** Every status of the product, when no status is asked for. */
    private readonly statuses: StatusDirectory,
  ) {}

  async execute(query: CountTicketsByStatusQuery): Promise<Result<{ readonly counts: readonly TicketStatusCount[] }, CountTicketsByStatusError>> {
    const granted = this.filters.scopeOf(query.actor);
    if (granted.isErr()) return granted;
    const asked = this.statusIdsOf(query.statusIds);
    if (asked.isErr()) return asked;
    const resolved = await this.filters.resolve(query, granted.unwrap()); // the list's filters; `statusIds` is not one of them
    if (resolved.isErr()) return resolved;
    const filters = resolved.unwrap();

    const productId = canonicalUuid(query.productId) as string; // `resolve` refused one that is not an id
    const statusIds = asked.unwrap() ?? (await this.statuses.statusIdsOf(productId));
    if (filters === undefined) return Ok({ counts: statusIds.map((statusId) => ({ statusId, count: 0, capped: false })) }); // no role in any product: nothing to read
    const rows = await this.reader.countByStatus(filters, statusIds, STATUS_COUNT_CAP);
    return Ok({ counts: rows.map(({ statusId, count }) => ({ statusId, count, capped: count >= STATUS_COUNT_CAP })) });
  }

  /** The statuses asked for, canonical and each once, or `undefined` for every status of the product. Between 1 and 50, every one an id. */
  private statusIdsOf(asked: readonly string[] | undefined): Result<readonly string[] | undefined, InvalidTicketQueryError> {
    if (asked === undefined) return Ok(undefined);
    if (asked.length === 0 || asked.length > MAX_COUNTED_STATUSES) return Err(new InvalidTicketQueryError('statusIds'));
    const canonical = asked.map((id) => canonicalUuid(id));
    if (canonical.some((id) => id === undefined)) return Err(new InvalidTicketQueryError('statusIds'));
    return Ok([...new Set(canonical as string[])]);
  }
}
