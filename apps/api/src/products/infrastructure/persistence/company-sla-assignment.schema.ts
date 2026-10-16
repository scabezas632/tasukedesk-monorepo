import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const COMPANY_SLA_ASSIGNMENTS_COLLECTION = 'company_sla_policies';

/** ADR-0060 §3: the policy of a product a company of the organization is assigned. Ids only (golden rule 7). */
export interface CompanySlaAssignmentDoc {
  _id: Binary;
  /** ADR-0030: the tenant the row belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  companyId: Binary;
  policyId: Binary;
}

export const CompanySlaAssignmentSchema = new Schema<CompanySlaAssignmentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    companyId: { type: Schema.Types.UUID, required: true },
    policyId: { type: Schema.Types.UUID, required: true },
  },
  { collection: COMPANY_SLA_ASSIGNMENTS_COLLECTION, versionKey: false, timestamps: false },
);

// One assignment per (product, company): the unique key the upsert of an assignment writes on. It is also the «Empresas» tab of a product: its companies by id, newest first.
export const PRODUCT_COMPANY_INDEX_KEY = { tenantId: 1, productId: 1, companyId: 1 } as const;
CompanySlaAssignmentSchema.index(PRODUCT_COMPANY_INDEX_KEY, { unique: true });
// The page of a company (§6): its policy in each product, in one read.
CompanySlaAssignmentSchema.index({ tenantId: 1, companyId: 1, productId: 1 });
