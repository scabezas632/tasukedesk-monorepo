import type { ProductRepository } from '../../products/domain/product.repository.js';
import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../../products/domain/product.errors.js';
import { computeSatisfactionSurveyMetrics } from './satisfaction-survey-metrics.js';
import type { CsatSurveyFactStore } from './ports/csat-survey-fact.store.js';
import type { SatisfactionReportPolicy } from './satisfaction-report.policy.js';

/** What the metrics read of the CSAT projection: the sent cohort of a period. */
export type CsatSurveyCohortReader = Pick<CsatSurveyFactStore, 'listSentBetween'>;

export interface GetSatisfactionSurveyMetricsQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly from: Date;
  readonly to: Date;
}

export type GetSatisfactionSurveyMetricsError = ProductAdministrationNotAllowedError | ProductNotFoundError;

export type SatisfactionSurveyMetricsView = ReturnType<typeof computeSatisfactionSurveyMetrics> & {
  readonly from: string;
  readonly to: string;
};

/** ADR-0086 §7, ADR-0089 §1: aggregate CSAT metrics for a period from the projection of `analytics`, read by the agents whose role in the product reaches its `reportMinimumRole` (ADR-0089 §3). */
export class GetSatisfactionSurveyMetrics {
  constructor(
    private readonly facts: CsatSurveyCohortReader,
    private readonly products: ProductRepository,
    private readonly policy: SatisfactionReportPolicy,
  ) {}

  async execute(query: GetSatisfactionSurveyMetricsQuery): Promise<Result<SatisfactionSurveyMetricsView, GetSatisfactionSurveyMetricsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const member = this.policy.member(query.actor, productId);
    if (member.isErr()) return member;

    const product = await this.products.findById(productId);
    if (product.isNone()) return Err(new ProductNotFoundError(productId));
    const allowed = this.policy.check(query.actor, productId, product.unwrap().satisfactionSurvey.reportMinimumRole);
    if (allowed.isErr()) return allowed;

    const rows = await this.facts.listSentBetween(productId, query.from, query.to);
    const computed = computeSatisfactionSurveyMetrics(rows, productId, query.from, query.to);
    return Ok({
      ...computed,
      from: query.from.toISOString(),
      to: query.to.toISOString(),
    });
  }
}
