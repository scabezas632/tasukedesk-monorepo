import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanySlaAssignments } from '../application/ports/company-sla-assignments.js';
import type { PolicySla, ProductPolicySlaReader, ProductSlaReader } from '../application/ports/product-sla.reader.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { calendarOf } from '../domain/product-sla.js';
import type { ProductSlaSettings } from '../domain/product-sla.js';

/**
 * Implements `ProductSlaReader` (ADR-0058) and `ProductPolicySlaReader` (ADR-0060) from the product aggregate: its SLA settings with the business calendar rebuilt from what
 * is stored, and the targets of the default policy, or of the policy a company is assigned in the product.
 */
export class ProductsSlaReader implements ProductSlaReader, ProductPolicySlaReader {
  constructor(
    private readonly products: ProductRepository,
    private readonly assignments: CompanySlaAssignments,
  ) {}

  slaOf(productId: string): Promise<Option<PolicySla>> {
    return this.slaFor(productId, null);
  }

  async slaFor(productId: string, companyId: string | null): Promise<Option<PolicySla>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const found = await this.products.findById(id);
    if (found.isNone()) return None;
    const company = companyId === null ? undefined : canonicalUuid(companyId);
    const row = company === undefined ? undefined : await this.assignments.policyOf(id, company);
    const assigned = row !== undefined && row.isSome() ? row.unwrap() : null;
    return found.map((product) => slaOfPolicy(product, assigned));
  }

  async policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return new Map();
    const found = await this.products.findById(id);
    return found.isNone() ? new Map() : new Map(found.unwrap().slaPolicies.policies.map((policy) => [policy.id, policy.name] as const));
  }
}

function slaOfPolicy(product: Product, policyId: string | null): PolicySla {
  const sla = product.sla;
  const policy = product.effectiveSlaPolicy(policyId);
  const { enabledAt, calendarHistory } = product.slaTimeline;
  return {
    productId: product.id,
    policyId: policy.id,
    policyName: policy.name,
    enabled: sla.enabled,
    enabledAt: sla.enabled ? enabledAt : null,
    pauseOnHold: sla.pauseOnHold,
    measureFirstResponse: sla.measureFirstResponse,
    unmeasuredTakeTeamIds: sla.unmeasuredTakeTeamIds,
    calendar: calendarOf(sla),
    calendarHistory: calendarHistory.map((period) => ({ calendar: calendarOf({ ...sla, calendar: period.calendar } satisfies ProductSlaSettings), until: period.until })),
    customerTargets: policy.customerTargets,
    defaultLevelTargets: policy.defaultLevelTargets,
    levelTargets: policy.levelTargets,
  };
}
