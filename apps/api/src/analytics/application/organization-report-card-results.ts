import type { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { productListOf } from '../domain/organization-report-dashboard.js';
import { definitionOf } from '../domain/report-card.js';
import type { ReportCard, ReportCardDefinition } from '../domain/report-card.js';
import { ReportCardNotFoundError } from '../domain/report-dashboard.errors.js';
import type { InvalidReportCardError, InvalidReportDashboardError, ReportDashboardNotFoundError } from '../domain/report-dashboard.errors.js';
import { loadVisibleOfOrganization } from './organization-report-dashboard-reading.js';
import type { OrganizationReportDashboardQuery, OrganizationReportDashboardReadingDeps } from './organization-report-dashboard-reading.js';
import type { ReportDays } from './report-calculator.js';
import { resultOf, ticketsBehind } from './report-card-results.js';
import type { CalculationError, ReportCardResultView, ReportCardTicketsPage, ReportCardTicketsPageQuery, ReportResultDeps } from './report-card-results.js';
import { severalProducts } from './reported-products.js';
import type { ReportedProducts } from './reported-products.js';

export interface OrganizationReportCardResultsDeps extends OrganizationReportDashboardReadingDeps, ReportResultDeps {}

interface SavedCard extends OrganizationReportDashboardQuery {
  readonly cardId: string;
}
export type SavedOrganizationReportCardQuery = SavedCard & ReportDays;
type SavedCardError = ReportDashboardNotFoundError | ReportCardNotFoundError;

/** A saved card with the products of its dashboard, for who sees it. */
async function loadCard(deps: OrganizationReportDashboardReadingDeps, query: SavedCard): Promise<Result<{ readonly products: ReportedProducts; readonly card: ReportCard }, SavedCardError>> {
  const loaded = await loadVisibleOfOrganization(deps, query);
  if (loaded.isErr()) return Err(loaded.unwrapErr());
  const { productIds, cards } = loaded.unwrap();
  const cardId = canonicalUuid(query.cardId);
  const card = cards.find(({ id }) => id === cardId);
  return card === undefined ? Err(new ReportCardNotFoundError()) : Ok({ products: severalProducts(productIds), card });
}

/** The result of one saved card over the products of its dashboard (ADR-0192 §8). */
export class GetOrganizationReportCardResult {
  constructor(private readonly deps: OrganizationReportCardResultsDeps) {}

  async execute(query: SavedOrganizationReportCardQuery): Promise<Result<ReportCardResultView, SavedCardError | CalculationError>> {
    const loaded = await loadCard(this.deps, query);
    if (loaded.isErr()) return Err(loaded.unwrapErr());
    return resultOf(this.deps, loaded.unwrap().products, loaded.unwrap().card, query);
  }
}

export interface PreviewOrganizationReportCardQuery extends ReportDays {
  readonly actor: ActorRef;
  readonly productIds: readonly string[];
  readonly card: ReportCardDefinition;
}

/** A card that is not saved, over a list that may not be either, and that may be down to one product (ADR-0115 §3): only for who could write that dashboard. */
export class PreviewOrganizationReportCard {
  constructor(private readonly deps: OrganizationReportCardResultsDeps) {}

  async execute(
    query: PreviewOrganizationReportCardQuery,
  ): Promise<Result<ReportCardResultView, ProductAdministrationNotAllowedError | InvalidReportDashboardError | InvalidReportCardError | CalculationError>> {
    const productIds = productListOf(query.productIds);
    if (productIds.isErr()) return Err(productIds.unwrapErr());
    const role = this.deps.policy.creatorInAll(query.actor, productIds.unwrap());
    if (role.isErr()) return Err(role.unwrapErr());
    const card = definitionOf(query.card, 'ORGANIZATION');
    if (card.isErr()) return Err(card.unwrapErr());
    return resultOf(this.deps, severalProducts(productIds.unwrap()), card.unwrap(), query);
  }
}

/** The tickets behind a figure, from the same calculation that gave it. */
export class ListOrganizationReportCardTickets {
  constructor(private readonly deps: OrganizationReportCardResultsDeps) {}

  async execute(query: SavedCard & ReportCardTicketsPageQuery): Promise<Result<ReportCardTicketsPage, SavedCardError | CalculationError | InvalidListQueryError>> {
    const loaded = await loadCard(this.deps, query);
    if (loaded.isErr()) return Err(loaded.unwrapErr());
    return ticketsBehind(this.deps, loaded.unwrap().products, loaded.unwrap().card, query);
  }
}
