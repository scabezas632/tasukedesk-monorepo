import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** What an agent reads of its organization at `GET /v1/me` (Q7 of ADR-0030): never shown to a customer. */
export interface TenantProfile {
  readonly id: TenantId;
  readonly slug: string;
  readonly name: string;
}

/** Asked of the tenancy context: the organization with this id, if it exists. The identity context never imports its domain. */
export interface TenantProfileReader {
  profileOf(tenantId: TenantId): Promise<Option<TenantProfile>>;
}
