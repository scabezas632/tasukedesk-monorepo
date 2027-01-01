import type { ProductRole } from '../../shared/kernel/actor-ref.js';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ReportCard } from './report-card.js';
import { InvalidReportDashboardError } from './report-dashboard.errors.js';
import type { ReportDashboardFieldReason } from './report-dashboard.errors.js';
import { contentOf } from './report-dashboard.js';
import type { ReportDashboardContent, ReportDashboardProblem, StoredReportContent } from './report-dashboard.js';

/** ADR-0192 §8: one product has its own dashboards. */
export const MIN_REPORTED_PRODUCTS = 2;
export const MAX_REPORTED_PRODUCTS = 50;
export const MAX_ORGANIZATION_REPORT_DASHBOARDS = 20;

export const ORGANIZATION_REPORT_DASHBOARD_CREATED = 'analytics.organization-report-dashboard-created';
export const ORGANIZATION_REPORT_DASHBOARD_UPDATED = 'analytics.organization-report-dashboard-updated';
export const ORGANIZATION_REPORT_DASHBOARD_DELETED = 'analytics.organization-report-dashboard-deleted';

export interface OrganizationReportDashboardContent extends ReportDashboardContent {
  /** In the order they were chosen: the days of its cards are in the time zone of the first one. */
  readonly productIds: readonly string[];
}

export interface OrganizationReportDashboardSnapshot extends StoredReportContent {
  readonly id: string;
  readonly version: number;
  readonly productIds: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const refuse = (reason: ReportDashboardFieldReason): Result<never, InvalidReportDashboardError> => Err(new InvalidReportDashboardError('productIds', reason));

/** The products of a report, each one once: what a card may be tried over. */
export function productListOf(productIds: readonly string[]): Result<readonly string[], InvalidReportDashboardError> {
  if (productIds.length === 0) return refuse('TOO_FEW');
  if (productIds.length > MAX_REPORTED_PRODUCTS) return refuse('TOO_MANY');
  const ids = productIds.map(canonicalUuid).filter((id) => id !== undefined);
  if (ids.length < productIds.length) return refuse('INVALID');
  return new Set(ids).size < ids.length ? refuse('REPEATED') : Ok(ids);
}

/** The list as it is stored. `current`: the one the dashboard has, which may be shorter than a new one could be: a product that is deleted leaves it (ADR-0115 §3). */
export function reportedProductsOf(productIds: readonly string[], current: readonly string[] = []): Result<readonly string[], InvalidReportDashboardError> {
  const list = productListOf(productIds);
  if (list.isErr() || list.unwrap().length >= MIN_REPORTED_PRODUCTS) return list;
  const unchanged = list.unwrap().length === current.length && list.unwrap().every((id, at) => id === current[at]);
  return unchanged ? list : refuse('TOO_FEW');
}

/** ADR-0192 §8: a page of charts over a list of products, of the organization and of none of them. It holds definitions alone, as `ReportDashboard`. */
export class OrganizationReportDashboard extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: OrganizationReportDashboardSnapshot) {
    super(state.id, state.version);
  }

  static create(content: OrganizationReportDashboardContent, ctx: DomainContext): Result<OrganizationReportDashboard, ReportDashboardProblem> {
    const productIds = reportedProductsOf(content.productIds);
    if (productIds.isErr()) return Err(productIds.unwrapErr());
    const parsed = contentOf(content, new Set(), ctx, 'ORGANIZATION');
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const dashboard = new OrganizationReportDashboard({ id: ctx.nextId(), version: 0, productIds: productIds.unwrap(), ...parsed.unwrap(), createdAt: ctx.now, updatedAt: ctx.now });
    dashboard.emit(ORGANIZATION_REPORT_DASHBOARD_CREATED, ctx);
    return Ok(dashboard);
  }

  static fromSnapshot(snapshot: OrganizationReportDashboardSnapshot): OrganizationReportDashboard {
    return new OrganizationReportDashboard({ ...snapshot, productIds: [...snapshot.productIds], cards: [...snapshot.cards] });
  }

  get productIds(): readonly string[] {
    return this.state.productIds;
  }

  get minimumRole(): ProductRole {
    return this.state.minimumRole;
  }

  get cards(): readonly ReportCard[] {
    return this.state.cards;
  }

  /** Set by `delete`: the repository removes the record (and writes its event) instead of saving it. */
  get isDeleted(): boolean {
    return this.deleted;
  }

  /** Replaces the whole content and the list: a card it no longer names is gone. Changes and records nothing when all of it is the same. */
  update(content: OrganizationReportDashboardContent, ctx: DomainContext): Result<void, ReportDashboardProblem> {
    const productIds = reportedProductsOf(content.productIds, this.state.productIds);
    if (productIds.isErr()) return Err(productIds.unwrapErr());
    const parsed = contentOf(content, new Set(this.state.cards.map(({ id }) => id)), ctx, 'ORGANIZATION');
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const next = { productIds: productIds.unwrap(), ...parsed.unwrap() };
    const { productIds: current, name, periodDays, minimumRole, cards } = this.state;
    if (JSON.stringify(next) === JSON.stringify({ productIds: current, name, periodDays, minimumRole, cards })) return Ok(undefined);
    this.state = { ...this.state, ...next, updatedAt: ctx.now };
    this.emit(ORGANIZATION_REPORT_DASHBOARD_UPDATED, ctx);
    return Ok(undefined);
  }

  /** Definitive. Idempotent. */
  delete(ctx: DomainContext): void {
    if (this.deleted) return;
    this.deleted = true;
    this.emit(ORGANIZATION_REPORT_DASHBOARD_DELETED, ctx);
  }

  toSnapshot(): OrganizationReportDashboardSnapshot {
    return { ...this.state, version: this.version, productIds: [...this.state.productIds], cards: [...this.state.cards] };
  }

  private emit(type: string, ctx: DomainContext): void {
    const { productIds, minimumRole } = this.state;
    this.record(eventOf(type, { type: 'OrganizationReportDashboard', id: this.id, productId: null }, { reportDashboardId: this.id, productIds: [...productIds], minimumRole }, ctx));
  }
}
