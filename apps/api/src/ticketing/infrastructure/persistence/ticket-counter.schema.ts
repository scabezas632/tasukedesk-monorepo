import { Schema } from 'mongoose';

/** ADR-0018: the sequence of ticket numbers comes from the `counters` collection, one document per prefix. */
export const COUNTERS_COLLECTION = 'counters';

export interface TicketCounterDoc {
  /** The prefix: `IBU`, or `TRI` for tickets in triage. */
  _id: string;
  /** The last sequence handed out. */
  seq: number;
}

export const TicketCounterSchema = new Schema<TicketCounterDoc>(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true },
  },
  { collection: COUNTERS_COLLECTION, versionKey: false, timestamps: false },
);
