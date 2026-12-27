import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { BulletinKind, BulletinStage, ComponentImpact } from '../../domain/bulletin.js';

export const BULLETINS_COLLECTION = 'bulletins';

/** Where a bulletin is, taken from its dates when it is written: what every list asks for. */
export type BulletinState = 'DRAFT' | 'DISCARDED' | 'JOINED' | 'OPEN' | 'CLOSED';

/** One document per bulletin (ADR-0173 §2), its updates inside: they are read together, and there are 200 at most. */
export interface BulletinDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  state: BulletinState;
  kind: BulletinKind;
  /** Empty while nobody titled the draft of an alert. */
  title: string;
  components: { componentId: Binary; impact: ComponentImpact | null }[];
  /** Absent, as `schedule`, on an incident stored before either existed: it is for every company. Its next save writes both. */
  audience?: { kind: 'ALL' } | { kind: 'SOME'; companyIds: Binary[] };
  startedAt: Date | null;
  schedule?: { startsAt: Date | null; endsAt: Date | null; visibleFrom: Date | null } | null;
  draft: { stage: BulletinStage; text: string } | null;
  updates: { id: Binary; stage: BulletinStage; text: string; at: Date; authorId: Binary; editedAt: Date | null }[];
  /** `null`: the monitoring prepared it (ADR-0173 §6). */
  createdBy: Binary | null;
  /** Absent on a bulletin stored before the monitoring prepared any. */
  untouched?: boolean;
  createdAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  /** How many customers it happened to, written when who they were is forgotten (ADR-0173 §10); absent on a bulletin stored before it existed. */
  affectedTotal?: number | null;
  /** Absent on a bulletin stored before a draft could be discarded: then it was deleted. `into`: absent on one discarded before a draft could be joined to another. */
  discarded?: { at: Date; by: Binary | null; into?: Binary | null } | null;
  /** Absent while no alert is of it. Written beside the bulletin (`keepAlerts`), without moving its version; `ignored`: absent on those kept before a component could be ignored. */
  alerts?: { connectionIds: Binary[]; services: { name: string; since: Date }[]; total: number; active: number; firstFiredAt: Date; lastRecoveredAt: Date | null; ignored?: Binary[] };
}

const STAGES = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED', 'SCHEDULED', 'IN_PROGRESS', 'FINISHED'];
const hour = { type: Date, required: false, default: null };
const agentOrBulletin = { type: Schema.Types.UUID, required: false, default: null };
const alerts = new Schema(
  {
    connectionIds: { type: [{ type: Schema.Types.UUID }], required: true },
    services: { type: [new Schema({ name: { type: String, required: true }, since: { type: Date, required: true } }, { _id: false })], required: true },
    total: { type: Number, required: true },
    active: { type: Number, required: true },
    firstFiredAt: { type: Date, required: true },
    lastRecoveredAt: hour,
    ignored: { type: [{ type: Schema.Types.UUID }], required: false, default: undefined },
  },
  { _id: false },
);

export const BulletinSchema = new Schema<BulletinDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    state: { type: String, required: true, enum: ['DRAFT', 'DISCARDED', 'JOINED', 'OPEN', 'CLOSED'] },
    kind: { type: String, required: true, enum: ['INCIDENT', 'MAINTENANCE'] },
    title: { type: String, default: '' }, // a required one cannot be empty
    components: {
      type: [new Schema({ componentId: { type: Schema.Types.UUID, required: true }, impact: { type: String, required: false, default: null, enum: ['DEGRADED', 'DOWN', null] } }, { _id: false })],
      required: true,
    },
    audience: {
      type: new Schema({ kind: { type: String, required: true, enum: ['ALL', 'SOME'] }, companyIds: { type: [Schema.Types.UUID], required: false, default: undefined } }, { _id: false }),
      required: true,
    },
    startedAt: hour,
    schedule: { type: new Schema({ startsAt: hour, endsAt: hour, visibleFrom: hour }, { _id: false }), required: false, default: null },
    draft: { type: new Schema({ stage: { type: String, required: true, enum: STAGES }, text: { type: String, default: '' } }, { _id: false }), required: false, default: null },
    updates: {
      type: [
        new Schema(
          {
            id: { type: Schema.Types.UUID, required: true },
            stage: { type: String, required: true, enum: STAGES },
            text: { type: String, required: true },
            at: { type: Date, required: true },
            authorId: { type: Schema.Types.UUID, required: true },
            editedAt: { type: Date, required: false, default: null },
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    createdBy: { type: Schema.Types.UUID, required: false, default: null },
    untouched: { type: Boolean, required: false },
    createdAt: { type: Date, required: true },
    publishedAt: { type: Date, required: false, default: null },
    closedAt: { type: Date, required: false, default: null },
    affectedTotal: { type: Number, required: false, default: null },
    discarded: { type: new Schema({ at: { type: Date, required: true }, by: agentOrBulletin, into: agentOrBulletin }, { _id: false }), required: false, default: null },
    alerts: { type: alerts, required: false },
  },
  { collection: BULLETINS_COLLECTION, versionKey: false, timestamps: false },
);

BulletinSchema.index({ tenantId: 1, state: 1, _id: -1 }); // the open ones, the drafts and the pages of what is over, newest first; and their count
BulletinSchema.index({ tenantId: 1, closedAt: -1 }); // what was closed in the last hours, for the customers
BulletinSchema.index({ tenantId: 1, 'components.componentId': 1 }); // whether a component is named by any
