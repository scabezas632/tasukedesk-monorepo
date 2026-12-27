import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { MONITORING_SIGNAL_DAYS } from '../../application/ports/monitoring-signals.js';
import { IGNORED_SIGNAL_REASONS, SIGNAL_DEEDS, SIGNAL_KINDS } from '../../domain/monitoring-signal.js';
import type { IgnoredSignalReason, SignalContent, SignalDeed, SignalKind } from '../../domain/monitoring-signal.js';

export const MONITORING_SIGNALS_COLLECTION = 'monitoring_signals';

/** A signal of a monitoring tool (ADR-0173 §6): what was read of its message, never the message. */
export interface MonitoringSignalDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  connectionId: Binary;
  receivedAt: Date;
  content: { alert: SignalContent['alert']; word: string; services: string[] } | null;
  kind: SignalKind | null;
  /** Absent when the signal was taken: the indexes of the ignored ones hold only those that have it. */
  ignored?: IgnoredSignalReason;
  /** Absent until its work is done. */
  outcome?: { did: SignalDeed; bulletinId: Binary | null; left: number | null };
}

const alert = new Schema({ hash: { type: String, required: true }, shown: { type: String, required: true } }, { _id: false });
const outcome = new Schema({ did: { type: String, required: true, enum: SIGNAL_DEEDS }, bulletinId: { type: Schema.Types.UUID, default: null }, left: { type: Number, default: null } }, { _id: false });
const content = new Schema({ alert: { type: alert, required: true }, word: { type: String, required: true }, services: { type: [String], required: true } }, { _id: false });

export const MonitoringSignalSchema = new Schema<MonitoringSignalDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    connectionId: { type: Schema.Types.UUID, required: true },
    receivedAt: { type: Date, required: true },
    content: { type: content, default: null },
    kind: { type: String, enum: [...SIGNAL_KINDS, null], default: null },
    ignored: { type: String, enum: IGNORED_SIGNAL_REASONS, required: false },
    outcome: { type: outcome, required: false },
  },
  { collection: MONITORING_SIGNALS_COLLECTION, versionKey: false, timestamps: false },
);

// The signals of a connection, the newest first (UUIDv7 is the order of arrival).
MonitoringSignalSchema.index({ tenantId: 1, connectionId: 1, _id: -1 });
// The ignored ones, a few among many, and how many of them there are since a moment.
const ignoredOnly = { partialFilterExpression: { ignored: { $exists: true } } };
MonitoringSignalSchema.index({ tenantId: 1, connectionId: 1, _id: -1 }, { ...ignoredOnly, name: 'ignored_by_connection' });
MonitoringSignalSchema.index({ tenantId: 1, connectionId: 1, receivedAt: 1 }, ignoredOnly);
MonitoringSignalSchema.index({ receivedAt: 1 }, { expireAfterSeconds: MONITORING_SIGNAL_DAYS * 24 * 3600 });
