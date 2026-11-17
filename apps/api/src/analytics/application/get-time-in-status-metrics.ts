import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { reportEntryFilterOf } from './ports/report-entry-filter.js';
import type { ProductCalendarReader } from './ports/product-calendar.reader.js';
import type { TicketStatusFactStore, TicketStatusMeasuredFact } from './ports/ticket-status-fact.store.js';
import type { TimeInStatusReportAccessReader } from './ports/time-in-status-report-access.reader.js';
import type { SatisfactionReportPolicy } from './satisfaction-report.policy.js';
import { computeTimeInStatusMetrics } from './time-in-status-metrics.js';
import type { TimeInStatusByCategory } from './time-in-status-metrics.js';
import { TimeInStatusPeriodTooLargeError } from './time-in-status.errors.js';

/**
 * The most documents of the status projection one report reads (ADR-0114, Open Question 6): above it the period is refused, never answered with a partial figure.
 * Fixed from `mongo-ticket-status-fact.store.report.mongo.spec.ts` (worst case: six intervals of up to five days per ticket, America/Santiago calendar): the read
 * of 20 000 documents takes well under a second from the index, but the business-hours arithmetic is synchronous and costs about 140 microseconds per interval,
 * 16 seconds at 20 000 tickets. 4 000 keeps the worst case near three seconds; a shorter period fits any product above it.
 */
export const MAX_TIME_IN_STATUS_FACTS = 4_000;

/** What the report reads of the status projection: the facts of a product's tickets that may overlap a period. */
export type TicketStatusFactStream = Pick<TicketStatusFactStore, 'streamMeasuredBetween'>;

export interface GetTimeInStatusMetricsQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly from: Date;
  readonly to: Date;
  /** ADR-0116 §15: only the tickets that entered through this group, and/or through this alias of a group (ids). */
  readonly groupId?: string | undefined;
  readonly aliasId?: string | undefined;
}

export type GetTimeInStatusMetricsError = ProductAdministrationNotAllowedError | ProductNotFoundError | TimeInStatusPeriodTooLargeError;

/** Ids and figures only (ADR-0114): the panel names the statuses from the product's catalog. */
export interface TimeInStatusMetricsView {
  readonly from: string;
  readonly to: string;
  readonly categories: readonly TimeInStatusByCategory[];
}

/**
 * ADR-0114: for a product, the time its tickets spent in each status in a period, by category with the drill-down by status, in wall-clock and business seconds.
 * Read by the roles of the product that reach the minimum of ITS OWN time in status setting (decision 12, `PRODUCT_ADMIN` by default), never a tenant admin without
 * a role in it: `member` before the product is read, `check` after it, as the other reports of `analytics` do. The calendar is the product's current one, read once.
 */
export class GetTimeInStatusMetrics {
  constructor(
    private readonly facts: TicketStatusFactStream,
    private readonly products: TimeInStatusReportAccessReader,
    private readonly calendars: ProductCalendarReader,
    private readonly policy: SatisfactionReportPolicy,
    private readonly clock: Clock,
    private readonly maxFacts: number = MAX_TIME_IN_STATUS_FACTS,
  ) {}

  async execute(query: GetTimeInStatusMetricsQuery): Promise<Result<TimeInStatusMetricsView, GetTimeInStatusMetricsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const member = this.policy.member(query.actor, productId);
    if (member.isErr()) return member;

    const minimum = await this.products.timeInStatusMinimumRoleOf(productId);
    if (minimum.isNone()) return Err(new ProductNotFoundError(productId));
    const allowed = this.policy.check(query.actor, productId, minimum.unwrap());
    if (allowed.isErr()) return allowed;

    const calendar = await this.calendars.calendarOf(productId);
    if (calendar.isNone()) return Err(new ProductNotFoundError(productId));

    // One beyond the cap tells that there are more, without reading them all.
    const facts: TicketStatusMeasuredFact[] = [];
    for await (const fact of this.facts.streamMeasuredBetween(productId, query.from, query.to, this.maxFacts + 1, reportEntryFilterOf(query))) {
      facts.push(fact);
      if (facts.length > this.maxFacts) return Err(new TimeInStatusPeriodTooLargeError());
    }

    const computed = computeTimeInStatusMetrics(facts, productId, query.from, query.to, this.clock.now(), calendar.unwrap());
    return Ok({ from: query.from.toISOString(), to: query.to.toISOString(), categories: computed.categories });
  }
}
