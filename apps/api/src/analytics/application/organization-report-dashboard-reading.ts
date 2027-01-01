import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { OrganizationReportDashboard, OrganizationReportDashboardSnapshot } from '../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardRepository } from '../domain/organization-report-dashboard.repository.js';
import { ReportDashboardNotFoundError } from '../domain/report-dashboard.errors.js';
import type { ReportDashboardPolicy } from './report-dashboard.policy.js';

export interface OrganizationReportDashboardReadingDeps {
  readonly dashboards: OrganizationReportDashboardRepository;
  readonly policy: ReportDashboardPolicy;
}

export interface OrganizationReportDashboardQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly reportDashboardId: string;
}

export interface OrganizationReportDashboardListItem extends Omit<OrganizationReportDashboardSnapshot, 'cards'> {
  readonly cardCount: number;
}

/** ADR-0192 §8: whoever reaches the least role of the dashboard in all of its products. */
const canSee = (policy: ReportDashboardPolicy, actor: ActorRef, dashboard: OrganizationReportDashboard): boolean =>
  policy.leastRole(actor, dashboard.productIds).map((role) => policy.canSee(role, dashboard)).unwrapOr(false);

/** The dashboard the caller sees, or none: one they may not see is not told apart from one that does not exist. */
export async function loadVisibleOfOrganization(
  { dashboards, policy }: OrganizationReportDashboardReadingDeps,
  { actor, reportDashboardId }: OrganizationReportDashboardQuery,
): Promise<Result<OrganizationReportDashboard, ReportDashboardNotFoundError>> {
  const found = await dashboards.findById(reportDashboardId);
  return found.isSome() && canSee(policy, actor, found.unwrap()) ? Ok(found.unwrap()) : Err(new ReportDashboardNotFoundError());
}

/** The dashboards of several products the caller sees, in the order they were created. Whoever sees none gets an empty list. */
export class ListOrganizationReportDashboards {
  constructor(private readonly deps: OrganizationReportDashboardReadingDeps) {}

  async execute({ actor }: Pick<OrganizationReportDashboardQuery, 'actor'>): Promise<readonly OrganizationReportDashboardListItem[]> {
    const visible = (await this.deps.dashboards.list()).filter((dashboard) => canSee(this.deps.policy, actor, dashboard));
    return visible.map((dashboard) => {
      const { cards, ...rest } = dashboard.toSnapshot();
      return { ...rest, cardCount: cards.length };
    });
  }
}

/** One dashboard with its cards: none of them has figures by agent (§8), so whoever sees it reads them all. */
export class GetOrganizationReportDashboard {
  constructor(private readonly deps: OrganizationReportDashboardReadingDeps) {}

  async execute(query: OrganizationReportDashboardQuery): Promise<Result<OrganizationReportDashboardSnapshot, ReportDashboardNotFoundError>> {
    return (await loadVisibleOfOrganization(this.deps, query)).map((dashboard) => dashboard.toSnapshot());
  }
}
