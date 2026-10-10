import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const COMPANIES_COLLECTION = 'companies';

export interface CompanyDoc extends VersionedDoc {
  /** ADR-0030 §6: the tenant the company belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  name: string;
  /** `companyNameKey(name)`: what makes two names the same company. Derived on every save, never edited. */
  nameKey: string;
  /** Normalized e-mail domains (not personal data). */
  domains: string[];
}

export const CompanySchema = new Schema<CompanyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    nameKey: { type: String, required: true },
    domains: { type: [String], default: [] },
  },
  { collection: COMPANIES_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030 §6): companies are per tenant. The list of companies of a tenant, newest first.
CompanySchema.index({ tenantId: 1, _id: -1 });
// Two companies of a tenant never share a name or a domain, and only the index can say so under a race: the loser fails with a duplicate key. The
// domain index is multikey and PARTIAL: a company without domains has an empty array, which a multikey index would store as one `undefined` entry,
// so two such companies would collide. It also answers "which company owns this e-mail domain" (step 3 of the contact resolution) without a scan.
export const COMPANY_NAME_INDEX_KEY = { tenantId: 1, nameKey: 1 } as const;
export const COMPANY_DOMAIN_INDEX_KEY = { tenantId: 1, domains: 1 } as const;
CompanySchema.index(COMPANY_NAME_INDEX_KEY, { unique: true });
CompanySchema.index(COMPANY_DOMAIN_INDEX_KEY, { unique: true, partialFilterExpression: { 'domains.0': { $exists: true } } });
