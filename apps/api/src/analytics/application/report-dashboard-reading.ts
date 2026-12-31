import type { ActorRef, ProductRole } from '../../shared/kernel/actor-ref.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ReportDashboardNotFoundError } from '../domain/report-dashboard.errors.js';
import type { ReportDashboard, ReportDashboardSnapshot } from '../domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../domain/report-dashboard.repository.js';
import type { ReportDashboardPolicy } from './report-dashboard.policy.js';

export interface ReportDashboardReadingDeps {
  readonly dashboards: ReportDashboardRepository;
  readonly policy: ReportDashboardPolicy;
}

export interface ReportDashboardQuery {
  readonly actor: ActorRef;
  /** The caller's text, as the id below: they arrive in a path. */
  readonly productId: string;
}

/** A dashboard in the list, with how many of its cards the caller reads. */
export interface ReportDashboardListItem extends Omit<ReportDashboardSnapshot, 'cards'> {
  readonly cardCount: number;
}

/** The dashboard of THAT product the role sees, or none: neither another product's nor one above the role is told apart from one that does not exist. */
export async function loadVisible(deps: ReportDashboardReadingDeps, role: ProductRole, productId: string, reportDashboardId: string): Promise<Result<ReportDashboard, ReportDashboardNotFoundError>> {
  const found = await deps.dashboards.findById(reportDashboardId);
  if (found.isNone() || found.unwrap().productId !== productId || !deps.policy.canSee(role, found.unwrap())) return Err(new ReportDashboardNotFoundError());
  return Ok(found.unwrap());
}

/** ADR-0192 §4: the dashboards of a product the caller sees, in the order they were created. */
export class ListReportDashboards {
  constructor(private readonly deps: ReportDashboardReadingDeps) {}

  async execute({ actor, productId: asked }: ReportDashboardQuery): Promise<Result<readonly ReportDashboardListItem[], ProductAdministrationNotAllowedError>> {
    const productId = canonicalUuid(asked) ?? asked;
    const member = this.deps.policy.member(actor, productId);
    if (member.isErr()) return Err(member.unwrapErr());
    const role = member.unwrap();
    const visible = (await this.deps.dashboards.listByProduct(productId)).filter((dashboard) => this.deps.policy.canSee(role, dashboard));
    return Ok(
      visible.map((dashboard) => {
        const { cards, ...rest } = dashboard.toSnapshot();
        return { ...rest, cardCount: this.deps.policy.cardsFor(role, cards).length };
      }),
    );
  }
}

/** One dashboard, with the cards the caller reads. */
export class GetReportDashboard {
  constructor(private readonly deps: ReportDashboardReadingDeps) {}

  async execute(query: ReportDashboardQuery & { readonly reportDashboardId: string }): Promise<Result<ReportDashboardSnapshot, ProductAdministrationNotAllowedError | ReportDashboardNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const role = this.deps.policy.member(query.actor, productId);
    if (role.isErr()) return Err(role.unwrapErr());
    const loaded = await loadVisible(this.deps, role.unwrap(), productId, query.reportDashboardId);
    if (loaded.isErr()) return Err(loaded.unwrapErr());
    const snapshot = loaded.unwrap().toSnapshot();
    return Ok({ ...snapshot, cards: this.deps.policy.cardsFor(role.unwrap(), snapshot.cards) });
  }
}
