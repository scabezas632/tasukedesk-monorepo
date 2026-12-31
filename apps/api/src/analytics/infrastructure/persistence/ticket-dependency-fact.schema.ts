import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKET_DEPENDENCY_FACTS_COLLECTION = 'ticket_dependency_facts';

export interface TicketDependencyTransitionDoc {
  kind: string;
  at: Date;
  version: number;
}

/** One dependency of the projection (ADR-0110 §6): ids, transition kinds, versions and instants only. Never a number, a subject or a customer (golden rule 7). */
export interface TicketDependencyFactDoc {
  /** The dependency id. */
  _id: Binary;
  tenantId: Binary;
  originTicketId: Binary;
  originProductId: Binary;
  dependentTicketId: Binary;
  dependentProductId: Binary;
  /** In version order, one per version. */
  transitions: TicketDependencyTransitionDoc[];
  /** Derived from the transitions, for the index of a period: when it first opened (null while no opening arrived) and when it last closed (null while open). */
  openedAt: Date | null;
  closedAt: Date | null;
}

const TransitionSchema = new Schema<TicketDependencyTransitionDoc>(
  {
    kind: { type: String, required: true },
    at: { type: Date, required: true },
    version: { type: Number, required: true },
  },
  { _id: false },
);

export const TicketDependencyFactSchema = new Schema<TicketDependencyFactDoc>(
  {
    _id: { type: Buffer, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    originTicketId: { type: Buffer, required: true },
    originProductId: { type: Buffer, required: true },
    dependentTicketId: { type: Buffer, required: true },
    dependentProductId: { type: Buffer, required: true },
    transitions: { type: [TransitionSchema], default: [] },
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  { collection: TICKET_DEPENDENCY_FACTS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// The dependencies of the tickets of a product that may have been open in a period (ADR-0110 §6).
TicketDependencyFactSchema.index({ tenantId: 1, originProductId: 1, openedAt: 1 });
// The internal requests a product received in a period (ADR-0192 §5).
TicketDependencyFactSchema.index({ tenantId: 1, dependentProductId: 1, openedAt: 1 });
