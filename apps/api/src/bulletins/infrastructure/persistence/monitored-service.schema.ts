import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const MONITORED_SERVICES_COLLECTION = 'monitored_services';

/** A service of the monitoring and the components it affects (ADR-0173 §7). */
export interface MonitoredServiceDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** As the monitoring tool writes it. */
  name: string;
  /** What makes two names the same service (`serviceKey`). */
  key: string;
  componentIds: Binary[];
  createdAt: Date;
  /** Absent until an alert names it: only an alert writes it, so saving the service never puts an older one back. */
  lastAlert?: { at: Date; connectionId: Binary };
}

const lastAlert = new Schema({ at: { type: Date, required: true }, connectionId: { type: Schema.Types.UUID, required: true } }, { _id: false });

export const MonitoredServiceSchema = new Schema<MonitoredServiceDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    name: { type: String, required: true },
    key: { type: String, required: true },
    componentIds: { type: [{ type: Schema.Types.UUID }], required: true },
    createdAt: { type: Date, required: true },
    lastAlert: { type: lastAlert, required: false },
  },
  { collection: MONITORED_SERVICES_COLLECTION, versionKey: false, timestamps: false },
);

// One service per name in an organization; it also finds those of an alert and lists them all by name.
MonitoredServiceSchema.index({ tenantId: 1, key: 1 }, { unique: true });
