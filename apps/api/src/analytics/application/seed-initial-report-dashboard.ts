import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { INITIAL_REPORT_DASHBOARD } from '../domain/initial-report-dashboard.js';
import type { ReportDashboardSeeds } from '../domain/initial-report-dashboard.js';
import { ReportDashboard } from '../domain/report-dashboard.js';
import type { ReportDashboardRepository } from '../domain/report-dashboard.repository.js';
import type { ProductNameReader } from './ports/product-name.reader.js';

export interface SeedInitialReportDashboardCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface SeedInitialReportDashboardDeps {
  readonly dashboards: ReportDashboardRepository;
  readonly seeds: ReportDashboardSeeds;
  /** Whether the product is still there: its event may be handled after it was deleted, and nothing would ever erase the dashboard. */
  readonly products: ProductNameReader;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0192 §7: gives a new product its dashboard «General», as the system, in one unit of work with its mark. A product marked gets nothing again, so a redelivered
 * event changes nothing and a dashboard somebody deleted never comes back. The products that already existed get it from an organization migration, with the same mark.
 */
export class SeedInitialReportDashboard {
  constructor(private readonly deps: SeedInitialReportDashboardDeps) {}

  async execute(command: SeedInitialReportDashboardCommand): Promise<void> {
    const { dashboards, seeds, products, unitOfWork, contexts } = this.deps;
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) throw new Error('A product is seeded by its id'); // the event's contract has one
    const outcome = await unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      if (await seeds.isSeeded(productId)) return Ok(undefined);
      if (!(await products.namesOf([productId])).has(productId)) return Ok(undefined);
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'initial-report-dashboard' } });
      const created = ReportDashboard.create(productId, INITIAL_REPORT_DASHBOARD, ctx);
      if (created.isErr()) throw new Error(`The initial report dashboard is invalid: ${created.unwrapErr().code}`); // a bug of ours, never input
      const dashboard = created.unwrap();
      const saved = await dashboards.save(dashboard);
      if (saved.isErr()) return saved;
      await seeds.markSeeded(productId, dashboard.id, ctx.now);
      return Ok(undefined);
    });
    if (outcome.isErr()) throw outcome.unwrapErr(); // the event is handled again
  }
}
