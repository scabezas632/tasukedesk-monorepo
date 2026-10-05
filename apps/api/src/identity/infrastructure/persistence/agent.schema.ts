import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AGENTS_COLLECTION = 'agents';

export interface AgentDoc extends VersionedDoc {
  displayName: string;
  email: string | null;
  active: boolean;
  platformAdmin: boolean;
  identities: Array<{ provider: string; subject: string }>;
  memberships: Array<{ productId: Binary; role: string }>;
}

const IdentitySchema = new Schema({ provider: { type: String, required: true }, subject: { type: String, required: true } }, { _id: false });
const MembershipSchema = new Schema(
  { productId: { type: Schema.Types.UUID, required: true }, role: { type: String, required: true, enum: ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] } },
  { _id: false },
);

export const AgentSchema = new Schema<AgentDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    displayName: { type: String, required: true },
    email: { type: String, default: null },
    active: { type: Boolean, required: true },
    platformAdmin: { type: Boolean, required: true },
    identities: { type: [IdentitySchema], default: [] },
    memberships: { type: [MembershipSchema], default: [] },
  },
  { collection: AGENTS_COLLECTION, versionKey: false, timestamps: false },
);

// One identity belongs to one agent. A unique multikey index only forbids repeats ACROSS documents (repeats inside
// one array are the aggregate's job). It is partial because a document without identities would otherwise index
// as { provider: null, subject: null } and a second agent without identities would collide with it.
export const IDENTITY_INDEX_KEY = { 'identities.provider': 1, 'identities.subject': 1 } as const;
AgentSchema.index(IDENTITY_INDEX_KEY, { unique: true, partialFilterExpression: { 'identities.provider': { $exists: true } } });
AgentSchema.index({ platformAdmin: 1 }, { partialFilterExpression: { platformAdmin: true } });
// The list of agents (docs/04 "Administración"): newest first by id. The whole list reads `_id` backwards; the agents of one product start from their role and end
// in the same order, so the planner reads in order and stops at the limit instead of sorting what it found.
AgentSchema.index({ 'memberships.productId': 1, _id: -1 });

/**
 * One sentinel document serializes every change of the platform admin set (`lockPlatformAdminSet`). Its content is
 * meaningless: only the write matters, because two transactions writing it conflict.
 */
export const PLATFORM_ADMIN_GUARD_COLLECTION = 'platform_admin_guard';
export const PLATFORM_ADMIN_GUARD_ID = 'platform-admins';

export interface PlatformAdminGuardDoc {
  _id: string;
  revision: number;
}

export const PlatformAdminGuardSchema = new Schema<PlatformAdminGuardDoc>(
  { _id: { type: String, required: true }, revision: { type: Number, required: true } },
  { collection: PLATFORM_ADMIN_GUARD_COLLECTION, versionKey: false, timestamps: false },
);
