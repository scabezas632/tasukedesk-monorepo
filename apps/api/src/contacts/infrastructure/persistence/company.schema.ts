import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export const COMPANIES_COLLECTION = 'companies';

export interface CompanyDoc extends VersionedDoc {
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
    name: { type: String, required: true },
    nameKey: { type: String, required: true },
    domains: { type: [String], default: [] },
  },
  { collection: COMPANIES_COLLECTION, versionKey: false, timestamps: false },
);

// Two companies never share a name or a domain, and only the index can say so under a race: the loser fails with a
// duplicate key. The domain index is multikey and PARTIAL: a company without domains has an empty array, which a
// multikey index would store as one `undefined` entry, so two such companies would collide. It also answers "which
// company owns this e-mail domain" (step 3 of the contact resolution) without a scan.
export const COMPANY_NAME_INDEX_KEY = { nameKey: 1 } as const;
export const COMPANY_DOMAIN_INDEX_KEY = { domains: 1 } as const;
CompanySchema.index(COMPANY_NAME_INDEX_KEY, { unique: true });
CompanySchema.index(COMPANY_DOMAIN_INDEX_KEY, { unique: true, partialFilterExpression: { 'domains.0': { $exists: true } } });
