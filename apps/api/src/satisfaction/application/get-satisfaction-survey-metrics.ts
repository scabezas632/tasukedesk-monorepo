import type { ProductRepository } from '../../products/domain/product.repository.js';
import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import type { ProductReadPolicy } from '../../products/application/product-read.policy.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../../products/domain/product.errors.js';
import { computeSatisfactionSurveyMetrics } from './satisfaction-survey-metrics.js';
import type { SatisfactionSurveyMetricsReader } from './ports/satisfaction-survey-metrics.reader.js';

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

/** ADR-0086 §7: any agent with a role in the product reads aggregate CSAT metrics for a period. */
export class GetSatisfactionSurveyMetrics {
  constructor(
    private readonly metrics: SatisfactionSurveyMetricsReader,
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: GetSatisfactionSurveyMetricsQuery): Promise<Result<SatisfactionSurveyMetricsView, GetSatisfactionSurveyMetricsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;

    const product = await this.products.findById(productId);
    if (product.isNone()) return Err(new ProductNotFoundError(productId));

    const rows = await this.metrics.listRowsForProduct(productId, query.from, query.to);
    const computed = computeSatisfactionSurveyMetrics(rows, productId, query.from, query.to);
    return Ok({
      ...computed,
      from: query.from.toISOString(),
      to: query.to.toISOString(),
    });
  }
}
