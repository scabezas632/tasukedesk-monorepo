import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidReportDashboardError, ReportDashboardLimitReachedError } from '../domain/report-dashboard.errors.js';
import type { InvalidReportCardError, ReportDashboardNotFoundError } from '../domain/report-dashboard.errors.js';
import { MAX_REPORT_DASHBOARDS, ReportDashboard } from '../domain/report-dashboard.js';
import type { ReportDashboardContent } from '../domain/report-dashboard.js';
import type { ProductNameReader } from './ports/product-name.reader.js';
import { loadVisible } from './report-dashboard-reading.js';
import type { ReportDashboardReadingDeps } from './report-dashboard-reading.js';

export interface ReportDashboardAdministrationDeps extends ReportDashboardReadingDeps {
  /** Whether the product exists in the organization: a role naming a product is not proof of it. */
  readonly products: ProductNameReader;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface ProductCommand {
  readonly actor: ActorRef;
  /** The caller's text, as the id below: they arrive in a path. */
  readonly productId: string;
  readonly correlationId?: string | undefined;
}

interface DashboardCommand extends ProductCommand {
  readonly reportDashboardId: string;
}

export interface CreateReportDashboardCommand extends ProductCommand {
  readonly content: ReportDashboardContent;
}

export interface UpdateReportDashboardCommand extends DashboardCommand {
  /** The version the caller edited: another one is a 409, so an edit never silently overwrites another (ADR-0192 §9). */
  readonly expectedVersion: number;
  readonly content: ReportDashboardContent;
}

type ContentError = InvalidReportDashboardError | InvalidReportCardError;
export type CreateReportDashboardError = ProductAdministrationNotAllowedError | ProductNotFoundError | ContentError | ReportDashboardLimitReachedError | ConcurrencyError;
export type UpdateReportDashboardError = ProductAdministrationNotAllowedError | ReportDashboardNotFoundError | ContentError | ConcurrencyError;
export type DeleteReportDashboardError = ProductAdministrationNotAllowedError | ReportDashboardNotFoundError | ConcurrencyError;

const canonical = (id: string): string => canonicalUuid(id) ?? id;

/** ADR-0192 §4: a new dashboard of a product, by a SUPERVISOR or a PRODUCT_ADMIN of it, for a role they reach. */
export class CreateReportDashboard {
  constructor(private readonly deps: ReportDashboardAdministrationDeps) {}

  async execute(command: CreateReportDashboardCommand): Promise<Result<{ readonly reportDashboardId: string; readonly version: number }, CreateReportDashboardError>> {
    const { dashboards, policy, products, unitOfWork, contexts } = this.deps;
    const productId = canonical(command.productId);
    const role = policy.creator(command.actor, productId);
    if (role.isErr()) return Err(role.unwrapErr());
    if (!policy.mayPublishFor(role.unwrap(), command.content.minimumRole)) return Err(new InvalidReportDashboardError('minimumRole', 'ABOVE_OWN_ROLE'));
    if (!(await products.namesOf([productId])).has(productId)) return Err(new ProductNotFoundError(productId));
    const created = ReportDashboard.create(productId, command.content, contexts.create({ actor: command.actor, correlationId: command.correlationId }));
    if (created.isErr()) return Err(created.unwrapErr());
    const dashboard = created.unwrap();
    return unitOfWork.run(async (): Promise<Result<{ readonly reportDashboardId: string; readonly version: number }, CreateReportDashboardError>> => {
      if ((await dashboards.countByProduct(productId)) >= MAX_REPORT_DASHBOARDS) return Err(new ReportDashboardLimitReachedError(MAX_REPORT_DASHBOARDS));
      const saved = await dashboards.save(dashboard);
      return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ reportDashboardId: dashboard.id, version: dashboard.version + 1 });
    });
  }
}

/** Replaces the whole content of a dashboard at the version the caller saw. One above their role is not found, as when they read it. */
export class UpdateReportDashboard {
  constructor(private readonly deps: ReportDashboardAdministrationDeps) {}

  async execute(command: UpdateReportDashboardCommand): Promise<Result<{ readonly version: number }, UpdateReportDashboardError>> {
    const { dashboards, policy, unitOfWork, contexts } = this.deps;
    const productId = canonical(command.productId);
    const role = policy.creator(command.actor, productId);
    if (role.isErr()) return Err(role.unwrapErr());
    return unitOfWork.run(async (): Promise<Result<{ readonly version: number }, UpdateReportDashboardError>> => {
      const loaded = await loadVisible(this.deps, role.unwrap(), productId, command.reportDashboardId);
      if (loaded.isErr()) return Err(loaded.unwrapErr());
      const dashboard = loaded.unwrap();
      if (!policy.mayPublishFor(role.unwrap(), command.content.minimumRole)) return Err(new InvalidReportDashboardError('minimumRole', 'ABOVE_OWN_ROLE'));
      if (dashboard.version !== command.expectedVersion) return Err(new ConcurrencyError('ReportDashboard', dashboard.id));
      const updated = dashboard.update(command.content, contexts.create({ actor: command.actor, correlationId: command.correlationId }));
      if (updated.isErr()) return Err(updated.unwrapErr());
      if (dashboard.peekEvents().length === 0) return Ok({ version: dashboard.version }); // the same content: nothing to write
      const saved = await dashboards.save(dashboard);
      return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ version: dashboard.version + 1 });
    });
  }
}

/** The definitive delete of a dashboard: it holds definitions alone, so no figure is lost with it. */
export class DeleteReportDashboard {
  constructor(private readonly deps: ReportDashboardAdministrationDeps) {}

  async execute(command: DashboardCommand): Promise<Result<void, DeleteReportDashboardError>> {
    const { dashboards, policy, unitOfWork, contexts } = this.deps;
    const productId = canonical(command.productId);
    const role = policy.creator(command.actor, productId);
    if (role.isErr()) return Err(role.unwrapErr());
    return unitOfWork.run(async (): Promise<Result<void, DeleteReportDashboardError>> => {
      const loaded = await loadVisible(this.deps, role.unwrap(), productId, command.reportDashboardId);
      if (loaded.isErr()) return Err(loaded.unwrapErr());
      const dashboard = loaded.unwrap();
      dashboard.delete(contexts.create({ actor: command.actor, correlationId: command.correlationId }));
      return dashboards.save(dashboard);
    });
  }
}
