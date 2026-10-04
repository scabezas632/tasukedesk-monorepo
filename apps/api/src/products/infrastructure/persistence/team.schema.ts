import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TEAMS_COLLECTION = 'teams';

export interface TeamDoc extends VersionedDoc {
  productId: Binary;
  name: string;
  level: number;
  members: Binary[];
}

export const TeamSchema = new Schema<TeamDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    level: { type: Number, required: true },
    members: { type: [{ type: Schema.Types.UUID }], default: [] },
  },
  { collection: TEAMS_COLLECTION, versionKey: false, timestamps: false },
);

// ADR-0025: exactly one level-1 team per product. Unique and PARTIAL: only documents with level 1 are indexed, so any
// number of level 2+ teams coexist. It is what makes two concurrent creations of a help desk, or two concurrent moves
// to level 1, impossible (a read-then-write check cannot): the loser fails with a duplicate key.
export const HELP_DESK_INDEX_KEY = { productId: 1, level: 1 } as const;
TeamSchema.index(HELP_DESK_INDEX_KEY, { unique: true, partialFilterExpression: { level: 1 } });
// Teams of a product, by name (the admin's list; compound indexes start with productId).
TeamSchema.index({ productId: 1, name: 1 });
// Which teams an agent belongs to: read on every authenticated request (ActorRef.teamIds).
TeamSchema.index({ members: 1 });
