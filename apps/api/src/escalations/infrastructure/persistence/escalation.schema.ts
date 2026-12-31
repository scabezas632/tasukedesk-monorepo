import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ESCALATIONS_COLLECTION = 'escalations';

/**
 * RETENTION (Ley 21.719, Phase 4, ADR-0021): what people wrote in an escalation (the reason and summary, the reason of each redirect, the questions and their
 * answers, the notes, the resolution note or the return reason) may name the customer. Every one of those texts lives in a `pii` subdocument (of the escalation,
 * of a leg, of a request, of a note, of the closure) so that an anonymizer clears them in place; ids, states, levels and instants stay.
 */
export interface EscalationDoc extends VersionedDoc {
  /** ADR-0030: the tenant the escalation belongs to, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  ownerTeamId: Binary;
  /** ADR-0055 §8: one ticket in the pilot, several later. What `findByTicket` and the open-escalations reader query. */
  ticketIds: Binary[];
  /**
   * Each linked ticket, the first one its origin (ADR-0066): its escalation window (ADR-0053 §4, the id of the escalation that opened it) and, R3 review, the
   * contact and the company of its snapshot (ids only), for the history of a customer or a company (ADR-0057 §4). The contact is fixed per ticket; the company
   * follows `ticketing.ticket-company-changed`. Both ABSENT when the customer of that ticket was never recorded (opened without them): no history finds it (no
   * backfill: nothing was deployed). Both PRESENT, each an id or `null`, once recorded: a customer without ids is still known, so a later company link reaches
   * it. Never in an escalation response.
   */
  windows: Array<{ ticketId: Binary; windowKey: Binary; contactId?: Binary | null; companyId?: Binary | null }>;
  state: string;
  /** The team of the CURRENT leg, kept next to the legs (derived on every save): the queue of a team filters by it. */
  teamId: Binary;
  openedBy: Binary;
  openedAt: Date;
  /** `sla`: the level clocks of the leg (ADR-0058 §6); absent on a leg stored before them, `null` when it has none. Minutes, instants and closed words only. */
  legs: Array<{ teamId: Binary; level: number; startedAt: Date; takenBy: Binary | null; takenAt: Date | null; sla?: LegSlaDoc | null; pii: { reason: string | null } }>;
  informationRequests: Array<{ id: Binary; askedBy: Binary; askedAt: Date; answeredBy: Binary | null; answeredAt: Date | null; pii: { question: string; answer: string | null } }>;
  notes: Array<{ id: Binary; authorId: Binary; createdAt: Date; pii: { body: string } }>;
  /** `null`, never absent, while the escalation is open. */
  closure: { kind: string; by: Binary; at: Date; pii: { text: string } } | null;
  pii: { reason: string; summary: string };
  /** ADR-0058 §8: the product's SLA was off at the last save or walk, so the clocks give no due key. Absent on an escalation stored before it: not suspended. */
  levelSlaSuspended?: boolean;
  /**
   * The order of the queues (product decision of 2026-10-16, `levelSlaDueKeyOf`): the nearest due instant of a running level clock of the current leg, or
   * `NO_LEVEL_SLA_DUE`. Derived on every save; absent on an escalation stored before it.
   */
  levelSlaDueKey?: Date;
  /**
   * ADR-0161 §8: when the escalation is breached, or will be (`levelSlaBreachAtOf`), and when a running clock enters risk (`levelSlaAtRiskAtOf`): what the
   * «Vencidas» and «En riesgo» filters compare with the instant of the request. `null` where they do not apply (closed, SLA off, no running clock); absent on an
   * escalation stored before them (the migration `2026-12-21-001-escalation-queue-order` writes them). Derived on every save; instants only.
   */
  levelSlaBreachAt?: Date | null;
  levelSlaAtRiskAt?: Date | null;
  /**
   * ADR-0161 §9: a copy of the priority (as the rank of the ticket list, URGENT 0) and the subject of the FIRST ticket (`ticketIds[0]`), only to sort the lists by
   * them. NOT part of the aggregate: written by its own conditional update from the events of ticketing (`version`: the ticket's, so an older value never
   * replaces a newer), never by `save`. The subject is personal data: it lives under `pii`, like every text, and is in no row, response, log, event or cursor.
   */
  firstTicket?: { ticketId: Binary; version: number; priorityRank: number; pii: { subject: string | null } };
  /** ADR-0076 §2: the related tickets the link after escalating left out, with why (ids and closed words). Absent on an escalation stored before it: none. */
  relatedLinkSkips?: Array<{ ticketId: Binary; reason: string }>;
}

/** One level clock of a leg, as `SlaClockSnapshot` (ADR-0058 §6). */
export interface LevelClockDoc {
  targetMinutes: number;
  elapsedMinutes: number;
  /** `RUNNING`, `PAUSED` or `STOPPED` (SlaClockState). */
  state: string;
  since: Date;
  dueAt: Date | null;
  breachedAt: Date | null;
  metAt: Date | null;
}

/** The level clocks of a leg, as `LegSlaSnapshot`: the ticket priority their targets were taken for, the time to take and the time to resolve. */
export interface LegSlaDoc {
  /** ADR-0060: the policy of the targets; absent on clocks stored before it (no policy known). */
  policyId?: Binary | null;
  priority: string;
  /** ADR-0136 §5: `null` for a leg without a take clock; every document stored before it has one. */
  take: LevelClockDoc | null;
  /** ADR-0136 §5: the take clock alone is suspended; absent (not written while `false`) on legs stored before it, which read `false`. */
  takeSuspended?: boolean;
  resolve: LevelClockDoc;
  /** The due stretch of each notice of each clock (`LevelSlaRounds`); absent on clocks stored before it, which are in their first stretch. */
  rounds?: { TAKE: { AT_RISK: number; BREACHED: number }; RESOLVE: { AT_RISK: number; BREACHED: number } } | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const optionalUuid = { type: Schema.Types.UUID, required: false, default: null } as const;
const optionalDate = { type: Date, required: false, default: null } as const;

const LevelClockSchema = new Schema<LevelClockDoc>(
  {
    targetMinutes: { type: Number, required: true },
    elapsedMinutes: { type: Number, required: true },
    state: { type: String, required: true },
    since: { type: Date, required: true },
    dueAt: optionalDate,
    breachedAt: optionalDate,
    metAt: optionalDate,
  },
  { _id: false },
);

const LegSlaSchema = new Schema<LegSlaDoc>(
  {
    policyId: optionalUuid,
    priority: { type: String, required: true },
    take: { type: LevelClockSchema, required: false, default: null },
    takeSuspended: { type: Boolean, required: false },
    resolve: { type: LevelClockSchema, required: true },
    rounds: { type: Schema.Types.Mixed, required: false, default: null },
  },
  { _id: false },
);

const LegSchema = new Schema<EscalationDoc['legs'][number]>(
  {
    teamId: uuid,
    level: { type: Number, required: true },
    startedAt: { type: Date, required: true },
    takenBy: optionalUuid,
    takenAt: optionalDate,
    sla: { type: LegSlaSchema, required: false, default: null },
    pii: { type: new Schema({ reason: { type: String, required: false, default: null } }, { _id: false }), required: true },
  },
  { _id: false },
);

const RequestSchema = new Schema<EscalationDoc['informationRequests'][number]>(
  {
    id: uuid,
    askedBy: uuid,
    askedAt: { type: Date, required: true },
    answeredBy: optionalUuid,
    answeredAt: optionalDate,
    pii: { type: new Schema({ question: { type: String, required: true }, answer: { type: String, required: false, default: null } }, { _id: false }), required: true },
  },
  { _id: false },
);

const NoteSchema = new Schema<EscalationDoc['notes'][number]>(
  {
    id: uuid,
    authorId: uuid,
    createdAt: { type: Date, required: true },
    pii: { type: new Schema({ body: { type: String, required: true } }, { _id: false }), required: true },
  },
  { _id: false },
);

const ClosureSchema = new Schema<NonNullable<EscalationDoc['closure']>>(
  {
    kind: { type: String, required: true },
    by: uuid,
    at: { type: Date, required: true },
    pii: { type: new Schema({ text: { type: String, required: true } }, { _id: false }), required: true },
  },
  { _id: false },
);

export const EscalationSchema = new Schema<EscalationDoc>(
  {
    _id: uuid,
    version: { type: Number, required: true },
    tenantId: uuid,
    productId: uuid,
    ownerTeamId: uuid,
    ticketIds: { type: [{ type: Schema.Types.UUID }], required: true },
    // No default on the customer ids: an absent field means "never recorded", which `null` (recorded, no id) must not be confused with.
    windows: {
      type: [new Schema({ ticketId: uuid, windowKey: uuid, contactId: { type: Schema.Types.UUID, required: false }, companyId: { type: Schema.Types.UUID, required: false } }, { _id: false })],
      required: true,
    },
    state: { type: String, required: true },
    teamId: uuid,
    openedBy: uuid,
    openedAt: { type: Date, required: true },
    legs: { type: [LegSchema], required: true },
    informationRequests: { type: [RequestSchema], default: [] },
    notes: { type: [NoteSchema], default: [] },
    closure: { type: ClosureSchema, required: false, default: null },
    pii: { type: new Schema({ reason: { type: String, required: true }, summary: { type: String, required: true } }, { _id: false }), required: true },
    levelSlaSuspended: { type: Boolean, required: false, default: false },
    levelSlaDueKey: { type: Date, required: false },
    levelSlaBreachAt: { type: Date, required: false },
    levelSlaAtRiskAt: { type: Date, required: false },
    firstTicket: {
      type: new Schema({ ticketId: uuid, version: { type: Number, required: true }, priorityRank: { type: Number, required: true }, pii: { type: new Schema({ subject: { type: String, required: false, default: null } }, { _id: false }), required: true } }, { _id: false }),
      required: false,
    },
    relatedLinkSkips: { type: [new Schema({ ticketId: uuid, reason: { type: String, required: true } }, { _id: false })], required: false, default: undefined },
  },
  { collection: ESCALATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030: the chokepoint adds it to every query).
// The escalations of a ticket, oldest first (`findByTicket`), which is also what the open-escalations reader asks (golden rule 6, ADR-0053 §4).
EscalationSchema.index({ tenantId: 1, ticketIds: 1, _id: 1 });
// The queue of a team: the escalations whose current leg is at it, by state, the nearest due of a running level clock first, then newest first (keyset on
// the due key and the id), so a page reads in order and stops at the limit.
EscalationSchema.index({ tenantId: 1, teamId: 1, state: 1, levelSlaDueKey: 1, _id: -1 });
// ADR-0129 §6: the closed escalations of a queue (state is the equality of its two closed values), the most recently closed first, at one team or, for a supervisor
// reading every team of the product, at the product; and the open ones at the product, in the order of the team queue.
EscalationSchema.index({ tenantId: 1, teamId: 1, state: 1, 'closure.at': -1, _id: -1 });
EscalationSchema.index({ tenantId: 1, productId: 1, state: 1, levelSlaDueKey: 1, _id: -1 });
EscalationSchema.index({ tenantId: 1, productId: 1, state: 1, 'closure.at': -1, _id: -1 });
// ADR-0192 §5: the escalations of a product opened in a period, whatever became of them.
EscalationSchema.index({ tenantId: 1, productId: 1, openedAt: 1 });
// ADR-0056 §5: «Mis derivaciones», the open escalations of a help desk's tickets, each group by the nearest due first, then oldest first.
EscalationSchema.index({ tenantId: 1, ownerTeamId: 1, state: 1, levelSlaDueKey: 1, _id: 1 });
// ADR-0062 §4: «Derivé yo», the escalations an agent opened: the open ones in the order of the help desk's groups, the closed ones the most recently closed
// first. The help desk teams are a residual filter: an agent opens few escalations.
EscalationSchema.index({ tenantId: 1, openedBy: 1, state: 1, levelSlaDueKey: 1, _id: 1 });
EscalationSchema.index({ tenantId: 1, openedBy: 1, state: 1, 'closure.at': -1, _id: -1 });
// ADR-0129 §6: the closed escalations of «Todas» and «Asignadas a mí», the most recently closed first, by the help desk team that owns the ticket.
EscalationSchema.index({ tenantId: 1, ownerTeamId: 1, state: 1, 'closure.at': -1, _id: -1 });
// ADR-0055 §6, B8, R3 review, ADR-0066 §3: the tickets an escalation took to a team (any leg, open or closed) for ONE customer or company, which their history
// asks once per page: the read stays the size of that customer's escalations, whatever other customers have. The customer is on each link (multikey), and
// Mongo cannot compound two arrays, so the teams of the legs are a residual filter.
EscalationSchema.index({ tenantId: 1, 'windows.contactId': 1 });
EscalationSchema.index({ tenantId: 1, 'windows.companyId': 1 });
// ADR-0059 §3: the open escalations of a product, in id order, whose level clocks a change of its calendar rebases (a cursor walk).
EscalationSchema.index({ tenantId: 1, productId: 1, state: 1, _id: 1 });
// ADR-0115 §3: whether an escalation, of any product's ticket, ever reached a team of a product being deleted (any leg, so the current team too).
EscalationSchema.index({ tenantId: 1, 'legs.teamId': 1 });
// ADR-0065 §3: the escalations an agent took on any leg (multikey), in id order, which a deactivation walks to release them. The state is a residual filter:
// an agent takes few.
EscalationSchema.index({ tenantId: 1, 'legs.takenBy': 1, _id: 1 });
