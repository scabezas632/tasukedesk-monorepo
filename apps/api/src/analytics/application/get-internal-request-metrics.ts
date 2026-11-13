import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { computeInternalRequestMetrics } from './internal-request-metrics.js';
import type { InternalRequestMetricsByProduct } from './internal-request-metrics.js';
import type { ProductNameReader } from './ports/product-name.reader.js';
import type { ProductReportAccessReader } from './ports/product-report-access.reader.js';
import type { TicketDependencyFactStore } from './ports/ticket-dependency-fact.store.js';
import type { SatisfactionReportPolicy } from './satisfaction-report.policy.js';

/** What the metrics read of the dependency projection: the dependencies of a period. */
export type TicketDependencyWaitingReader = Pick<TicketDependencyFactStore, 'listWaitingBetween'>;

export interface GetInternalRequestMetricsQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly from: Date;
  readonly to: Date;
}

export type GetInternalRequestMetricsError = ProductAdministrationNotAllowedError | ProductNotFoundError;

export interface InternalRequestMetricsView {
  readonly from: string;
  readonly to: string;
  readonly ticketCount: number;
  readonly waitingSeconds: number;
  /** Each destination product with its current name, or null when it no longer exists. */
  readonly byProduct: readonly (InternalRequestMetricsByProduct & { readonly name: string | null })[];
}

/**
 * ADR-0110 §6: for the origin product, the tickets that depended on another product in a period and the time they waited, in total and by destination product,
 * from the dependency projection of `analytics`. Read by the same agents as the product's satisfaction report (ADR-0089 §3: a role in the product that reaches
 * its `reportMinimumRole`), the one report access a product configures.
 */
export class GetInternalRequestMetrics {
  constructor(
    private readonly facts: TicketDependencyWaitingReader,
    private readonly products: ProductReportAccessReader,
    private readonly names: ProductNameReader,
    private readonly policy: SatisfactionReportPolicy,
    private readonly clock: Clock,
  ) {}

  async execute(query: GetInternalRequestMetricsQuery): Promise<Result<InternalRequestMetricsView, GetInternalRequestMetricsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const member = this.policy.member(query.actor, productId);
    if (member.isErr()) return member;

    const minimum = await this.products.reportMinimumRoleOf(productId);
    if (minimum.isNone()) return Err(new ProductNotFoundError(productId));
    const allowed = this.policy.check(query.actor, productId, minimum.unwrap());
    if (allowed.isErr()) return allowed;

    const rows = await this.facts.listWaitingBetween(productId, query.from, query.to);
    const computed = computeInternalRequestMetrics(rows, productId, query.from, query.to, this.clock.now());
    const names = await this.names.namesOf(computed.byProduct.map((row) => row.productId));
    return Ok({
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      ticketCount: computed.ticketCount,
      waitingSeconds: computed.waitingSeconds,
      byProduct: computed.byProduct.map((row) => ({ ...row, name: names.get(row.productId) ?? null })),
    });
  }
}
