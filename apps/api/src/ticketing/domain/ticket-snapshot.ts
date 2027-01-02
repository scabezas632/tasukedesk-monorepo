import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { SystemContext } from './system-context.js';
import { copyCustomFieldValues } from './ticket-custom-fields.js';
import type { TicketCustomFieldValue } from './ticket-custom-fields.js';
import { copyTicketSla } from './ticket-sla.js';
import type { TicketSlaSnapshot } from './ticket-sla.js';
import { TicketStateType } from './ticket-vocabulary.js';
import type { ImportSystem, TicketOrigin, TicketPriority, TicketSource, TicketState } from './ticket-vocabulary.js';

/**
 * What the ticket remembers of the requester when it is opened (docs/03), so that history does not change when the contact
 * does. PERSONAL DATA: `displayName` and `email` never leave the ticket by an event, a log line or a span (golden rule 7) and a
 * stored ticket keeps them apart under `pii`, where an erasure clears them (ADR-0191 §4). The company
 * is an id and stays.
 */
export interface TicketContactSnapshot {
  companyId: string | null;
  displayName: string;
  email: string;
  /** ADR-0191 §5: the data of this contact are frozen now. Only said by who reads the contact to open a ticket: no ticket keeps it. */
  frozen?: true;
}

export interface TicketSnapshot {
  id: string;
  version: number;
  /** `{PREFIX}-{sequence}`, immutable (ADR-0018). */
  number: string;
  /** Empty only while the ticket is in triage (ADR-0018). */
  productId: string | null;
  /**
   * The level-1 team that owns the customer relationship (ADR-0025); empty only in triage. It never changes. A future change of owner must call
   * `UnrelateAllOf` in its unit of work (ADR-0076 §1): a relation always joins two tickets of one help desk.
   */
  ownerTeamId: string | null;
  assigneeId: string | null;
  state: TicketState;
  priority: TicketPriority;
  topicId: string | null;
  source: TicketSource;
  /**
   * The sender's own id for the request (an API id, a widget submission id), unique per product and source: the key of idempotent intake. For an imported
   * ticket, its number in the help desk it came from, namespaced by that help desk (`zendesk:12345`, `importedExternalId`): the key of an idempotent import.
   */
  externalId: string | null;
  /** The help desk an imported ticket came from (ADR-0078 §2), so that it can say «Zendesk #12345»; absent for every other ticket. */
  importedFrom?: ImportSystem;
  contactId: string;
  contact: TicketContactSnapshot;
  createdAt: Date;
  /** Set when the first public agent reply is delivered (`replyDelivered`, golden rule 4): the first response of the SLA. */
  firstResponseAt: Date | null;
  lastMessageAt: Date;
  /**
   * When the ticket last entered the state it is in: its opening, then every change of status (by an agent or by the system), its classification, discard
   * and restore. The late effects of a delivered reply compare it with the delivery (P18): a status chosen after the reply left is newer, and stays.
   */
  statusChangedAt: Date;
  /**
   * When the retention of the ticket's attachments started (ADR-0072 §6, mode `TICKET_RESOLVED`): the instant it last entered a SOLVED or CLOSED status or was
   * discarded, coming from outside those three. A move among them keeps it; leaving them (a reopening, a move back to work, a restore) clears it. `null` while
   * the ticket is not in one of them.
   */
  retentionStartsAt: Date | null;
  /**
   * When the ticket last entered a SOLVED-category status (ADR-0107 §15: the customer reads «Resuelta el 24 oct»). A move within SOLVED keeps it; leaving SOLVED (a
   * reopening, a move back to work, a close, a discard) clears it, and solving it again sets a new instant. `null` while the ticket is not SOLVED.
   */
  solvedAt: Date | null;
  /** Messages of both visibilities. A customer never sees this number: it would tell them how many internal notes there are. */
  messageCount: number;
  /** Set when the ticket was born from another one (a follow-up of a CLOSED ticket, a message split out of a thread: ADR-0035); `null` for the rest. Ids only. */
  origin: TicketOrigin | null;
  /**
   * What the ticket is about, in the words of its creator and later of the help desk (ADR-0039); `null` when it has none. PERSONAL DATA: a person typed it. Never in an event, a
   * log line or a span; a stored ticket keeps it under `pii`, where an erasure clears it (ADR-0191 §4).
   */
  subject: string | null;
  /**
   * The subject the ticket was opened with (ADR-0043), immutable: a rewrite of `subject` never touches it, and it is what the customer reads (`customerSubjectOf`). `null` when
   * the creator sent none, and for a follow-up or a split, born from a message. PERSONAL DATA, like the subject, kept under the same `pii`.
   */
  originalSubject: string | null;
  /** The first characters of the first customer message (`excerptOf`), kept so that a list can say what the ticket is about. PERSONAL DATA, like the subject. */
  excerpt: string;
  /** The customer's SLA clocks (ADR-0058), or `null` when the ticket has none (`startSlaClocks`). Kept with the ticket so that they change with it, in its unit of work. */
  sla: TicketSlaSnapshot | null;
  /**
   * ADR-0086 §1: how many times the ticket entered the `SOLVED` category; the active cycle is this number while it stays solved or after close until reopen.
   * `0` before the first resolution.
   */
  resolutionCycle: number;
  /** ADR-0086 §4: when true, `SendSatisfactionSurvey` skips this ticket (`SURVEY_SUPPRESSED`). */
  satisfactionSurveySuppressed: boolean;
  /**
   * The tags of the ticket (ADR-0091 §2): ids of tags of its product's catalog, without repeats, in the order they were added, at most `MAX_TAGS_PER_TICKET`. Internal marks: never
   * in a customer view, a notice or an integration (§6). A tag archived later stays until somebody removes it.
   */
  tagIds: string[];
  /**
   * ADR-0173 §5: the bulletin of Shirase the ticket is linked to, one at most, or `null`. Never in a customer view, a notice or an integration, and it moves nothing of the
   * ticket: neither its status nor its clocks.
   */
  bulletinId: string | null;
  /**
   * ADR-0116 §8: the product group the ticket entered through. Only in its stored document: no view, widget, panel or integration shows it; it bounds moves (§13),
   * rules (§14) and reports (§15). `null` for a ticket that did not enter through a group, and for one stored before ADR-0116. A move or a split inherits it (§13).
   */
  groupId: string | null;
  /** ADR-0116 §8: the alias of the group the customer chose; `null` exactly when `groupId` is. It may later point to another product (§13): it records the way in. */
  aliasId: string | null;
  /**
   * The label of the alias when the ticket was opened, which the customer reads in «Mis consultas» and the panel shows; a rename of the alias never changes it.
   * Text an administrator wrote: never in an event, a log line or a span. `null` exactly when `aliasId` is.
   */
  aliasLabel: string | null;
  /**
   * ADR-0118 §8: the page the ticket was opened from and the customer's technical data, as the widget (or a product backend) sent them and the use case kept them
   * (cleaned, the page only from an origin the widget allows). Agents only: never in an event, an integration, a log line or a customer view (golden rule 7).
   * `null` for a ticket opened without it (e-mail, an import, the panel) and for one stored before ADR-0118. A move inherits it (§11); a split does not.
   */
  systemContext: SystemContext | null;
  /**
   * ADR-0118 §3: the custom field values of the ticket, one per field that has one (an empty field is absent), with a SELECT's label as a snapshot. They survive a
   * topic change and the archive of their field (§6). Text a person wrote or chose: never in a log line, a span or an integration (golden rule 7). Empty for a ticket
   * opened without them (e-mail, an import, a move or a split in this phase) and for one stored before ADR-0118.
   */
  customFields: TicketCustomFieldValue[];
  /**
   * ADR-0125 §2: the escalation window of the ticket as ticketing tracks it, open while any escalation of the ticket or any dependency it opened (ADR-0110 §3) is open,
   * with what the window must remember when its last item closes. Absent (or `null`) while none is tracked, and on a ticket stored before ADR-0125 (no migration: a
   * window open at the deploy is learnt at its next change). Flags only.
   */
  escalationWindow?: TicketEscalationWindow | null;
  /**
   * ADR-0191 §4: when the data of its person was erased. Its texts, its files and its contact are gone and its figures stay; it takes no change any more, whatever its
   * status. Absent (or `null`) for every other ticket, with no migration.
   */
  erasedAt?: Date | null;
  /**
   * ADR-0191 §5: since when nobody uses it, because its person asked for it or because it was kept when they were erased. Everything stays as it was, and nobody acts on it nor takes
   * anything of it out. Absent (or `null`) for every other ticket, with no migration.
   */
  frozenAt?: Date | null;
  /** ADR-0191 §5: its person is frozen and this one goes on, because they accept it or opened it later: it is frozen in the change that ends it. Absent is `false`. */
  freezesAtEnd?: boolean;
}

/** ADR-0125 §2: an open escalation window. `anyResolved`: an escalation of the window was resolved, or a dependency of it ended SOLVED or CLOSED. */
export interface TicketEscalationWindow {
  readonly anyResolved: boolean;
}

/** Whether a state belongs to the group whose attachments age (ADR-0072 §6): a SOLVED or CLOSED status, or the discard. */
export const isResolved = (state: TicketState): boolean =>
  state.type === TicketStateType.DISCARDED || (state.type === TicketStateType.PRODUCT && (state.statusCategory === StatusCategory.SOLVED || state.statusCategory === StatusCategory.CLOSED));

/** Whether a state is a status of the SOLVED category (ADR-0107 §15: `solvedAt`). */
export const isSolved = (state: TicketState): boolean => state.type === TicketStateType.PRODUCT && state.statusCategory === StatusCategory.SOLVED;

function copyState(state: TicketState): TicketState {
  return state.type === TicketStateType.DISCARDED ? { ...state, discardedAt: new Date(state.discardedAt), previous: state.previous === null ? null : { ...state.previous } } : { ...state };
}

const copyInstant = (instant: Date | null): Date | null => (instant === null ? null : new Date(instant));

/** Nothing of a ticket is shared with who reads it or hands it in. */
export function copyTicketSnapshot(snapshot: TicketSnapshot): TicketSnapshot {
  return {
    ...snapshot,
    state: copyState(snapshot.state),
    contact: { ...snapshot.contact },
    origin: snapshot.origin === null ? null : { ...snapshot.origin },
    createdAt: new Date(snapshot.createdAt),
    firstResponseAt: snapshot.firstResponseAt === null ? null : new Date(snapshot.firstResponseAt),
    lastMessageAt: new Date(snapshot.lastMessageAt),
    statusChangedAt: new Date(snapshot.statusChangedAt),
    // A snapshot of before ADR-0072 has no field: no start known.
    retentionStartsAt: copyInstant(snapshot.retentionStartsAt ?? null),
    ...(snapshot.erasedAt instanceof Date ? { erasedAt: new Date(snapshot.erasedAt) } : {}),
    ...(snapshot.frozenAt instanceof Date ? { frozenAt: new Date(snapshot.frozenAt) } : {}),
    solvedAt: copyInstant(snapshot.solvedAt ?? null), // a snapshot of before ADR-0107 §15 has no field: none known
    sla: copyTicketSla(snapshot.sla ?? null),
    resolutionCycle: snapshot.resolutionCycle ?? 0,
    satisfactionSurveySuppressed: snapshot.satisfactionSurveySuppressed ?? false,
    tagIds: [...(snapshot.tagIds ?? [])], // a snapshot of before ADR-0091 has no tags
    bulletinId: snapshot.bulletinId ?? null, // a snapshot of before ADR-0173 has none
    // A snapshot of before ADR-0116 §8 has none: the ticket did not enter through a group.
    groupId: snapshot.groupId ?? null,
    aliasId: snapshot.aliasId ?? null,
    aliasLabel: snapshot.aliasLabel ?? null,
    systemContext: copySystemContext(snapshot.systemContext ?? null), // a snapshot of before ADR-0118 has none
    customFields: copyCustomFieldValues(snapshot.customFields ?? []), // nor custom field values
    // ADR-0125 §2: present only while a window is tracked, so a snapshot without one reads as before (the store writes `null` to close it).
    ...(snapshot.escalationWindow === undefined || snapshot.escalationWindow === null ? {} : { escalationWindow: { ...snapshot.escalationWindow } }),
  };
}

export function copySystemContext(context: SystemContext | null): SystemContext | null {
  if (context === null) return null;
  return { ...context, sourcePage: context.sourcePage === null ? null : { ...context.sourcePage }, viewport: context.viewport === null ? null : { ...context.viewport } };
}
