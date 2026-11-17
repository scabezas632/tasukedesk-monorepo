import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { reportEntryFilterOf } from './ports/report-entry-filter.js';
import type { ProductReportAccessReader } from './ports/product-report-access.reader.js';
import type { CsatBreakdownDimension, CsatSurveyFactStore } from './ports/csat-survey-fact.store.js';
import { computeSatisfactionSurveyBreakdown } from './satisfaction-survey-breakdown.js';
import type { SatisfactionSurveyBreakdownGroup } from './satisfaction-survey-breakdown.js';
import type { SatisfactionReportPolicy } from './satisfaction-report.policy.js';

/** What the breakdown reads of the CSAT projection: the sent cohort of a period, counted in the store by key and rating. */
export type CsatSurveyTallyReader = Pick<CsatSurveyFactStore, 'tallySentBetween'>;

export interface GetSatisfactionSurveyBreakdownQuery {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly from: Date;
  readonly to: Date;
  /** ADR-0116 §15: only the tickets that entered through this group, and/or through this alias of a group (ids). */
  readonly groupId?: string | undefined;
  readonly aliasId?: string | undefined;
  readonly dimension: CsatBreakdownDimension;
}

export type GetSatisfactionSurveyBreakdownError = ProductAdministrationNotAllowedError | ProductNotFoundError;

export interface SatisfactionSurveyBreakdownView {
  readonly from: string;
  readonly to: string;
  readonly dimension: CsatBreakdownDimension;
  readonly groups: readonly SatisfactionSurveyBreakdownGroup[];
}

/**
 * ADR-0086 §7, ADR-0089 §1: the CSAT metrics of a period broken down by assignee, owner team, topic or channel, from the projection of `analytics` and with the same
 * cohort as the report. Ids only: clients name them. Read by the roles that reach the product's `reportMinimumRole`, and by assignee only from SUPERVISOR up.
 */
export class GetSatisfactionSurveyBreakdown {
  constructor(
    private readonly facts: CsatSurveyTallyReader,
    private readonly products: ProductReportAccessReader,
    private readonly policy: SatisfactionReportPolicy,
  ) {}

  async execute(query: GetSatisfactionSurveyBreakdownQuery): Promise<Result<SatisfactionSurveyBreakdownView, GetSatisfactionSurveyBreakdownError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const member = this.policy.member(query.actor, productId);
    if (member.isErr()) return member;

    const minimum = await this.products.reportMinimumRoleOf(productId);
    if (minimum.isNone()) return Err(new ProductNotFoundError(productId));
    const allowed = this.policy.checkBreakdown(query.actor, productId, minimum.unwrap(), query.dimension);
    if (allowed.isErr()) return allowed;

    const tallies = await this.facts.tallySentBetween(productId, query.from, query.to, query.dimension, reportEntryFilterOf(query));
    return Ok({
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      dimension: query.dimension,
      groups: computeSatisfactionSurveyBreakdown(tallies),
    });
  }
}
