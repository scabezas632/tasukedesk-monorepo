import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const MONITORING_ALERTS_COLLECTION = 'monitoring_alerts';

/** An alert of a tool in the incident it is of (ADR-0173 §6): one document each, as an incident may have thousands. */
export interface MonitoringAlertDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  connectionId: Binary;
  alert: { hash: string; shown: string };
  bulletinId: Binary;
  services: string[];
  firstFiredAt: Date;
  lastFiredAt: Date;
  times: number;
  recoveredAt: Date | null;
}

export const MonitoringAlertSchema = new Schema<MonitoringAlertDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    connectionId: { type: Schema.Types.UUID, required: true },
    alert: { type: new Schema({ hash: { type: String, required: true }, shown: { type: String, required: true } }, { _id: false }), required: true },
    bulletinId: { type: Schema.Types.UUID, required: true },
    services: { type: [String], required: true },
    firstFiredAt: { type: Date, required: true },
    lastFiredAt: { type: Date, required: true },
    times: { type: Number, required: true },
    recoveredAt: { type: Date, required: false, default: null },
  },
  { collection: MONITORING_ALERTS_COLLECTION, versionKey: false, timestamps: false },
);

MonitoringAlertSchema.index({ tenantId: 1, connectionId: 1, 'alert.hash': 1, _id: -1 }); // the last one of an identifier
MonitoringAlertSchema.index({ tenantId: 1, bulletinId: 1, _id: -1 }); // those of an incident, the newest first
