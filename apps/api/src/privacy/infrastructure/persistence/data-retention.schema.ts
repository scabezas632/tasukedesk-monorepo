import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const DATA_RETENTION_COLLECTION = 'data_retention';

/** How long an organization keeps its data (ADR-0191 §6). There is none while nobody saved it, and then nothing is deleted. */
export interface DataRetentionDoc {
  /** The id of the organization: one for each. */
  _id: Binary;
  version: number;
  tenantId: Binary;
  ticketMonths: number;
  auditMonths: number;
  products: Array<{ productId: Binary; ticketMonths: number }>;
  configuredAt: Date;
  configuredBy: Binary;
}

const id = { type: Schema.Types.UUID, required: true } as const;
const months = { type: Number, required: true } as const;

export const DataRetentionSchema = new Schema<DataRetentionDoc>(
  {
    _id: id,
    version: { type: Number, required: true },
    tenantId: id,
    ticketMonths: months,
    auditMonths: months,
    products: { type: [new Schema({ productId: id, ticketMonths: months }, { _id: false })], required: true },
    configuredAt: { type: Date, required: true },
    configuredBy: id,
  },
  { collection: DATA_RETENTION_COLLECTION, versionKey: false, timestamps: false },
);
