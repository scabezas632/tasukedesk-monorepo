import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { MONITORING_TOOLS } from '../../domain/monitoring-connection.js';
import type { MonitoringTool } from '../../domain/monitoring-connection.js';

export const MONITORING_CONNECTIONS_COLLECTION = 'monitoring_connections';

/** A connection with a monitoring tool (ADR-0173 §6). Of its keys, only what finds them and the SHA-256 (hex) of their secrets. */
export interface MonitoringConnectionDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  tool: MonitoringTool;
  name: string;
  serviceLabel: string | null;
  key: { prefix: string; secretHash: string; createdAt: Date };
  previousKey: { prefix: string; secretHash: string; validUntil: Date } | null;
  createdBy: Binary;
  createdAt: Date;
  revokedAt: Date | null;
  /** Absent until a signal arrives: only its arrival writes it, so saving the connection never puts an older one back. */
  lastSignalAt?: Date;
}

const keyFields = { prefix: { type: String, required: true }, secretHash: { type: String, required: true } } as const;

export const MonitoringConnectionSchema = new Schema<MonitoringConnectionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    tool: { type: String, required: true, enum: MONITORING_TOOLS },
    name: { type: String, required: true },
    serviceLabel: { type: String, default: null },
    key: { type: new Schema({ ...keyFields, createdAt: { type: Date, required: true } }, { _id: false }), required: true },
    previousKey: { type: new Schema({ ...keyFields, validUntil: { type: Date, required: true } }, { _id: false }), default: null },
    createdBy: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastSignalAt: { type: Date, required: false },
  },
  { collection: MONITORING_CONNECTIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// The lookup of every signal, by either key. Unique: two connections with one prefix would make a key ambiguous.
MonitoringConnectionSchema.index({ tenantId: 1, 'key.prefix': 1 }, { unique: true });
MonitoringConnectionSchema.index({ tenantId: 1, 'previousKey.prefix': 1 });
// The list, the newest first (UUIDv7 is the order of creation).
MonitoringConnectionSchema.index({ tenantId: 1, _id: -1 });
