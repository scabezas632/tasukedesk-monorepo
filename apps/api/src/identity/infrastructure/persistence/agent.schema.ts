import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';

export const AGENTS_COLLECTION = 'agents';

export interface AgentDoc extends VersionedDoc {
  /** ADR-0030: the tenant the agent belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  displayName: string;
  email: string | null;
  active: boolean;
  tenantAdmin: boolean;
  identities: Array<{ provider: string; subject: string }>;
  memberships: Array<{ productId: Binary; role: string }>;
  /** ADR-0170 §9: absent on agents written before Dojo existed (read as none). */
  knowledgeMemberships?: Array<{ productId: Binary; role: string }>;
  /** ADR-0173 §9: absent on agents written before Shirase existed (read as not held). */
  bulletinPublisher?: boolean;
  /** ADR-0191 §2: absent on agents written before it (read as not held). */
  privacyOfficer?: boolean;
  /** ADR-0102 §2: absent on agents written before the profile existed (read as no avatar). */
  avatar?: { version: number; storageId?: string } | null;
  /** ADR-0102 §5, §6: absent on agents written before the profile existed (read as the defaults). Read leniently by the domain (`restorePreferences`). */
  preferences?: Record<string, unknown>;
}

const IdentitySchema = new Schema({ provider: { type: String, required: true }, subject: { type: String, required: true } }, { _id: false });
const MembershipSchema = new Schema(
  { productId: { type: Schema.Types.UUID, required: true }, role: { type: String, required: true, enum: Object.values(ProductRole) } },
  { _id: false },
);

const KnowledgeMembershipSchema = new Schema(
  { productId: { type: Schema.Types.UUID, required: true }, role: { type: String, required: true, enum: Object.values(KnowledgeRole) } },
  { _id: false },
);

export const AgentSchema = new Schema<AgentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    displayName: { type: String, required: true },
    email: { type: String, default: null },
    active: { type: Boolean, required: true },
    tenantAdmin: { type: Boolean, required: true },
    identities: { type: [IdentitySchema], default: [] },
    memberships: { type: [MembershipSchema], default: [] },
    // Optional, no default: an older document keeps no field it never had, and reads as no role (no migration, ADR-0170 §9).
    knowledgeMemberships: { type: [KnowledgeMembershipSchema], default: undefined },
    // Optional, no default: an older document reads as not held (no migration, ADR-0173 §9).
    bulletinPublisher: { type: Boolean, default: undefined },
    privacyOfficer: { type: Boolean, default: undefined },
    // Optional, no default: an older document keeps no field it never had, and the mapper reads its absence as the defaults (no migration, ADR-0102).
    avatar: { type: new Schema({ version: { type: Number, required: true }, storageId: { type: String, required: false } }, { _id: false }), default: undefined },
    preferences: { type: Schema.Types.Mixed, default: undefined },
  },
  { collection: AGENTS_COLLECTION, versionKey: false, timestamps: false },
);

// One identity belongs to one agent OF A TENANT (ADR-0030, Q1: the same account may be a separate agent in several tenants). A unique
// multikey index only forbids repeats ACROSS documents (repeats inside one array are the aggregate's job). It is partial because a document
// without identities would otherwise index as { provider: null, subject: null } and a second agent without identities would collide with it.
// Every index of a tenant-scoped collection starts with the tenant.
export const IDENTITY_INDEX_KEY = { tenantId: 1, 'identities.provider': 1, 'identities.subject': 1 } as const;
AgentSchema.index(IDENTITY_INDEX_KEY, { unique: true, partialFilterExpression: { 'identities.provider': { $exists: true } } });
AgentSchema.index({ tenantId: 1, tenantAdmin: 1 }, { partialFilterExpression: { tenantAdmin: true } });
// The list of agents (docs/04 "Administración"): newest first by id, within the tenant. The whole list reads its tenant by `_id` backwards; the agents of one
// product start from their role and end in the same order, so the planner reads in order and stops at the limit instead of sorting what it found.
AgentSchema.index({ tenantId: 1, _id: -1 });
AgentSchema.index({ tenantId: 1, 'memberships.productId': 1, _id: -1 });
// ADR-0170 §9: the same for the people of a product in Dojo. Not partial, though most agents hold no role there: MongoDB takes no partial index for one side of the list's `$or`.
AgentSchema.index({ tenantId: 1, 'knowledgeMemberships.productId': 1, _id: -1 });
// ADR-0048 §4: an e-mail from an agent of the organization in a customer thread is their internal note: the sender is looked up by address.
AgentSchema.index({ tenantId: 1, email: 1 }, { partialFilterExpression: { email: { $type: 'string' } } });

/**
 * One sentinel document PER TENANT serializes every change of the administration of that tenant (`lockTenantAdministration`:
 * its admin set, and the count of its identity providers):
 * its `_id` embeds the tenant, so two tenants never wait for each other. Its content is meaningless: only the write matters,
 * because two transactions writing it conflict.
 */
// The stored names predate ADR-0030's rename of the role; they are internal, so they stay.
export const TENANT_ADMIN_GUARD_COLLECTION = 'platform_admin_guard';
export const TENANT_ADMIN_GUARD_ID = 'platform-admins';

export interface TenantAdminGuardDoc {
  _id: string;
  tenantId: Binary;
  revision: number;
}

export const TenantAdminGuardSchema = new Schema<TenantAdminGuardDoc>(
  { _id: { type: String, required: true }, tenantId: { type: Schema.Types.UUID, required: true }, revision: { type: Number, required: true } },
  { collection: TENANT_ADMIN_GUARD_COLLECTION, versionKey: false, timestamps: false },
);

/**
 * The model of the sentinel on `connection`, registered once per connection: several repositories (and test files) share a connection, and
 * Mongoose only accepts a repeated registration of a name when it carries the same schema instance, so an existing registration is reused.
 */
export function tenantAdminGuardModel(connection: Connection): Model<TenantAdminGuardDoc> {
  return (connection.models['TenantAdminGuard'] as Model<TenantAdminGuardDoc> | undefined) ?? connection.model<TenantAdminGuardDoc>('TenantAdminGuard', TenantAdminGuardSchema);
}
