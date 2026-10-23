import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TICKET_SEARCH_ENGINES } from '../../application/ports/ticket-search.js';
import type { TicketSearchEngine } from '../../application/ports/ticket-search.js';

export const TICKET_SEARCH_SETTINGS_COLLECTION = 'ticket_search_settings';

/**
 * ADR-0082 §2: the ticket search settings of an organization, one document per organization: the engine it chose, when and by whom. A collection of its own,
 * like `integration_settings`. An engine, an id and an instant only: never the text of a search.
 */
export interface TicketSearchSettingDoc {
  tenantId: Binary;
  engine: TicketSearchEngine;
  updatedAt: Date;
  updatedBy: Binary;
}

export const TicketSearchSettingSchema = new Schema<TicketSearchSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    engine: { type: String, enum: TICKET_SEARCH_ENGINES, required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, required: true },
  },
  { collection: TICKET_SEARCH_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One per organization: two choices at once leave one document.
TicketSearchSettingSchema.index({ tenantId: 1 }, { unique: true });
