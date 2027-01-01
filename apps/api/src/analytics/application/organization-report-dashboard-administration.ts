import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MAX_ORGANIZATION_REPORT_DASHBOARDS, OrganizationReportDashboard, reportedProductsOf } from '../domain/organization-report-dashboard.js';
import type { OrganizationReportDashboardContent } from '../domain/organization-report-dashboard.js';
import { InvalidReportDashboardError, ReportDashboardLimitReachedError } from '../domain/report-dashboard.errors.js';
import type { ReportDashboardNotFoundError } from '../domain/report-dashboard.errors.js';
import type { ReportDashboardProblem } from '../domain/report-dashboard.js';
import { loadVisibleOfOrganization } from './organization-report-dashboard-reading.js';
import type { OrganizationReportDashboardQuery, OrganizationReportDashboardReadingDeps } from './organization-report-dashboard-reading.js';
import type { ProductNameReader } from './ports/product-name.reader.js';

export interface OrganizationReportDashboardAdministrationDeps extends OrganizationReportDashboardReadingDeps {
  /** Whether each product exists in the organization: a role naming a product is not proof of it. */
  readonly products: ProductNameReader;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string | undefined;
}

export interface CreateOrganizationReportDashboardCommand extends Command {
  readonly content: OrganizationReportDashboardContent;
}

export interface UpdateOrganizationReportDashboardCommand extends Command, OrganizationReportDashboardQuery {
  /** The version the caller edited: another one is a 409, so an edit never silently overwrites another (ADR-0192 §9). */
  readonly expectedVersion: number;
  readonly content: OrganizationReportDashboardContent;
}

type WriteError = ProductAdministrationNotAllowedError | ProductNotFoundError | ReportDashboardProblem | ConcurrencyError;
export type CreateOrganizationReportDashboardError = WriteError | ReportDashboardLimitReachedError;
export type UpdateOrganizationReportDashboardError = WriteError | ReportDashboardNotFoundError;
export type DeleteOrganizationReportDashboardError = ProductAdministrationNotAllowedError | ReportDashboardNotFoundError | ConcurrencyError;

/** The list and the least role of a new content, by what its author may do: in every product of the list, and never for a role above their lowest one. */
async function mayWrite(
  { policy, products }: OrganizationReportDashboardAdministrationDeps,
  actor: ActorRef,
  content: OrganizationReportDashboardContent,
  current: readonly string[] = [],
): Promise<Result<void, ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidReportDashboardError>> {
  const parsed = reportedProductsOf(content.productIds, current);
  if (parsed.isErr()) return Err(parsed.unwrapErr());
  const productIds = parsed.unwrap();
  const role = policy.creatorInAll(actor, productIds);
  if (role.isErr()) return Err(role.unwrapErr());
  if (!policy.mayPublishFor(role.unwrap(), content.minimumRole)) return Err(new InvalidReportDashboardError('minimumRole', 'ABOVE_OWN_ROLE'));
  const added = productIds.filter((productId) => !current.includes(productId));
  const names = added.length === 0 ? new Map<string, string>() : await products.namesOf(added);
  const gone = added.find((productId) => !names.has(productId));
  return gone === undefined ? Ok(undefined) : Err(new ProductNotFoundError(gone));
}

/** ADR-0192 §8: a new dashboard over a list of products, by who supervises every one of them. */
export class CreateOrganizationReportDashboard {
  constructor(private readonly deps: OrganizationReportDashboardAdministrationDeps) {}

  async execute(command: CreateOrganizationReportDashboardCommand): Promise<Result<{ readonly reportDashboardId: string; readonly version: number }, CreateOrganizationReportDashboardError>> {
    const { dashboards, unitOfWork, contexts } = this.deps;
    const allowed = await mayWrite(this.deps, command.actor, command.content);
    if (allowed.isErr()) return Err(allowed.unwrapErr());
    const created = OrganizationReportDashboard.create(command.content, contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    if (created.isErr()) return Err(created.unwrapErr());
    const dashboard = created.unwrap();
    return unitOfWork.run(async (): Promise<Result<{ readonly reportDashboardId: string; readonly version: number }, CreateOrganizationReportDashboardError>> => {
      if ((await dashboards.count()) >= MAX_ORGANIZATION_REPORT_DASHBOARDS) return Err(new ReportDashboardLimitReachedError(MAX_ORGANIZATION_REPORT_DASHBOARDS, 'organization'));
      const saved = await dashboards.save(dashboard);
      return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ reportDashboardId: dashboard.id, version: dashboard.version + 1 });
    });
  }
}

/** Replaces the whole content and the list, at the version the caller saw: who edits it supervises the products it had and the ones it gets. */
export class UpdateOrganizationReportDashboard {
  constructor(private readonly deps: OrganizationReportDashboardAdministrationDeps) {}

  async execute(command: UpdateOrganizationReportDashboardCommand): Promise<Result<{ readonly version: number }, UpdateOrganizationReportDashboardError>> {
    const { dashboards, policy, unitOfWork, contexts } = this.deps;
    return unitOfWork.run(async (): Promise<Result<{ readonly version: number }, UpdateOrganizationReportDashboardError>> => {
      const loaded = await loadVisibleOfOrganization(this.deps, command);
      if (loaded.isErr()) return Err(loaded.unwrapErr());
      const dashboard = loaded.unwrap();
      const owner = policy.creatorInAll(command.actor, dashboard.productIds);
      if (owner.isErr()) return Err(owner.unwrapErr());
      const allowed = await mayWrite(this.deps, command.actor, command.content, dashboard.productIds);
      if (allowed.isErr()) return Err(allowed.unwrapErr());
      if (dashboard.version !== command.expectedVersion) return Err(new ConcurrencyError('OrganizationReportDashboard', dashboard.id));
      const updated = dashboard.update(command.content, contexts.create({ actor: command.actor, correlationId: command.correlationId }));
      if (updated.isErr()) return Err(updated.unwrapErr());
      if (dashboard.peekEvents().length === 0) return Ok({ version: dashboard.version }); // the same content: nothing to write
      const saved = await dashboards.save(dashboard);
      return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ version: dashboard.version + 1 });
    });
  }
}

/** The definitive delete of a dashboard: it holds definitions alone, so no figure is lost with it. */
export class DeleteOrganizationReportDashboard {
  constructor(private readonly deps: OrganizationReportDashboardAdministrationDeps) {}

  async execute(command: Command & OrganizationReportDashboardQuery): Promise<Result<void, DeleteOrganizationReportDashboardError>> {
    const { dashboards, policy, unitOfWork, contexts } = this.deps;
    return unitOfWork.run(async (): Promise<Result<void, DeleteOrganizationReportDashboardError>> => {
      const loaded = await loadVisibleOfOrganization(this.deps, command);
      if (loaded.isErr()) return Err(loaded.unwrapErr());
      const dashboard = loaded.unwrap();
      const owner = policy.creatorInAll(command.actor, dashboard.productIds);
      if (owner.isErr()) return Err(owner.unwrapErr());
      dashboard.delete(contexts.create({ actor: command.actor, correlationId: command.correlationId }));
      return dashboards.save(dashboard);
    });
  }
}
