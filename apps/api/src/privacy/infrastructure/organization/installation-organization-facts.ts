import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { OrganizationFacts } from '../../application/ports/organization-facts.js';

/** From the organization itself, the preferences of the officer and the retention of the files (ADR-0072 §5). */
export class InstallationOrganizationFacts implements OrganizationFacts {
  constructor(
    private readonly organizations: { findById(id: TenantId): Promise<Option<{ readonly name: string }>> },
    private readonly agents: { timeZoneOf(agentId: string): Promise<Option<string>> },
    private readonly retention: { current(): Promise<{ readonly days: number; readonly configured: boolean }> },
    private readonly tenants: TenantContext,
  ) {}

  async factsFor(officerId: string): Promise<{ readonly name: string; readonly timeZone: string; readonly filesKeptDays: number | null }> {
    const [organization, timeZone, { days, configured }] = await Promise.all([this.organizations.findById(this.tenants.current()), this.agents.timeZoneOf(officerId), this.retention.current()]);
    if (organization.isNone()) throw new Error('The organization of the request is not there');
    return { name: organization.unwrap().name, timeZone: timeZone.unwrapOr('UTC'), filesKeptDays: configured ? days : null };
  }
}
