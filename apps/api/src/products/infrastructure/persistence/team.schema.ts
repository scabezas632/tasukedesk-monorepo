import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TEAMS_COLLECTION = 'teams';

export interface TeamDoc extends VersionedDoc {
  /** ADR-0030: the tenant the team belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  name: string;
  level: number;
  members: Binary[];
}

export const TeamSchema = new Schema<TeamDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    level: { type: Number, required: true },
    members: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { collection: TEAMS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// ADR-0025: exactly one level-1 team per product. Unique and PARTIAL: only documents with level 1 are indexed, so any
// number of level 2+ teams coexist. It is what makes two concurrent creations of a help desk, or two concurrent moves
// to level 1, impossible (a read-then-write check cannot): the loser fails with a duplicate key.
export const HELP_DESK_INDEX_KEY = { tenantId: 1, productId: 1, level: 1 } as const;
TeamSchema.index(HELP_DESK_INDEX_KEY, { unique: true, partialFilterExpression: { level: 1 } });
// Teams of a product, by name (compound indexes start with productId).
TeamSchema.index({ tenantId: 1, productId: 1, name: 1 });
// The list of the teams of a product, newest first: keyset pages on the id, so the index ends in the order of the page (a page reads in order and stops at the limit).
TeamSchema.index({ tenantId: 1, productId: 1, _id: -1 });
// Which teams an agent belongs to: read on every authenticated request (ActorRef.teamIds).
TeamSchema.index({ tenantId: 1, members: 1 });
