import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { EscalationGroup, EscalationGroupReader } from '../../../ticketing/application/ports/escalation-group.reader.js';
import type { EscalatedTeamsReader } from '../../../ticketing/application/ports/escalated-teams.reader.js';
import type { EscalatedTicketsCustomer, EscalatedTicketsReader } from '../../../ticketing/application/ports/escalated-tickets.reader.js';
import type { OpenEscalationsReader } from '../../../ticketing/application/ports/open-escalations.reader.js';
import { EscalationState, OPEN_ESCALATION_STATES } from '../../domain/escalation.js';
import type { EscalationDoc } from './escalation.schema.js';

const OPEN = { $in: [...OPEN_ESCALATION_STATES] };

/**
 * Implements what ticketing asks of the escalations (like `TicketTeamOwnershipReader` does the other way): the validator `NO_OPEN_ESCALATIONS` (golden rule 6),
 * the escalation window of a ticket (ADR-0053 §4), the tickets an escalation links for a common reply (ADR-0076 §3) and the teams that read a ticket through an escalation (ADR-0055 §6: every team it passed through, as history). Over the escalations of the tenant of
 * the context, never a text: each query projects ids and the state only. Asked inside the transaction of a move, it reads what that transaction sees.
 */
export class MongoEscalationTicketReader implements OpenEscalationsReader, EscalatedTeamsReader, EscalatedTicketsReader, EscalationGroupReader {
  constructor(private readonly escalations: TenantScopedCollection<EscalationDoc>) {}

  async hasOpenEscalations(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return false;
    return (await this.escalations.findOne({ ticketIds: toBinary(id), state: OPEN }, { projection: { _id: 1 } })) !== null;
  }

  /** The key of the window of the ticket: every open escalation of it carries the same one, so any of them answers it. */
  async openWindowOf(ticketId: string): Promise<string | null> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return null;
    const doc = await this.escalations.findOne({ ticketIds: toBinary(id), state: OPEN }, { projection: { windows: 1 } });
    const link = doc?.windows.find((window) => fromBinary(window.ticketId) === id);
    return link === undefined ? null : fromBinary(link.windowKey);
  }

  /** ADR-0125 §3: whether an escalation of the ticket asked its help desk and waits for the answer. */
  async hasEscalationAwaitingInformation(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return false;
    return (await this.escalations.findOne({ ticketIds: toBinary(id), state: EscalationState.AWAITING_INFORMATION }, { projection: { _id: 1 } })) !== null;
  }

  /** ADR-0076 §3: the tickets the escalation links now, in the order they were linked (the origin ticket first), whatever its state. */
  async groupOf(escalationId: string): Promise<Option<EscalationGroup>> {
    const id = canonicalUuid(escalationId);
    if (id === undefined) return None;
    const doc = await this.escalations.findOne({ _id: toBinary(id) }, { projection: { ticketIds: 1 } });
    const ticketIds = doc?.ticketIds.map(fromBinary) ?? [];
    const originTicketId = ticketIds[0];
    return originTicketId === undefined ? None : Some({ originTicketId, ticketIds });
  }

  async teamsOf(ticketId: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const docs = await this.escalations.find({ ticketIds: toBinary(id) }, { projection: { 'legs.teamId': 1 } });
    return [...new Set(docs.flatMap((doc) => doc.legs.map((leg) => fromBinary(leg.teamId))))];
  }

  async ticketsEscalatedTo(teamIds: readonly string[], ticketIds: readonly string[]): Promise<ReadonlySet<string>> {
    const teams = [...new Set(teamIds.flatMap((teamId) => canonicalUuid(teamId) ?? []))];
    const tickets = [...new Set(ticketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []))];
    if (teams.length === 0 || tickets.length === 0) return new Set();
    const docs = await this.escalations.find({ ticketIds: { $in: tickets.map(toBinary) }, 'legs.teamId': { $in: teams.map(toBinary) } }, { projection: { ticketIds: 1 } });
    const asked = new Set(tickets);
    return new Set(docs.flatMap((doc) => doc.ticketIds.map(fromBinary)).filter((id) => asked.has(id)));
  }

  /**
   * B8, R3 review, ADR-0066 §3: through the index on the contact (or the company) of the links, with the teams of the legs as a residual filter, projecting the
   * links only. Answers the tickets of the links of that customer alone: an escalation also linked to other customers' tickets never shows them.
   */
  async ticketIdsEscalatedTo(teamIds: readonly string[], productIds: readonly string[], customer: EscalatedTicketsCustomer): Promise<readonly string[]> {
    const teams = [...new Set(teamIds.flatMap((teamId) => canonicalUuid(teamId) ?? []))];
    const products = [...new Set(productIds.flatMap((productId) => canonicalUuid(productId) ?? []))];
    const contactId = customer.contactId === undefined ? undefined : canonicalUuid(customer.contactId);
    const companyId = customer.companyId === undefined ? undefined : canonicalUuid(customer.companyId);
    if (teams.length === 0 || products.length === 0 || (contactId === undefined && companyId === undefined)) return []; // a history always names its customer
    if ((customer.contactId !== undefined && contactId === undefined) || (customer.companyId !== undefined && companyId === undefined)) return []; // not an id: nobody's
    const idOf = (binary: Binary | null | undefined): string | undefined => (binary === null || binary === undefined ? undefined : fromBinary(binary));
    const ofCustomer = (link: EscalationDoc['windows'][number]): boolean =>
      (contactId === undefined || idOf(link.contactId) === contactId) && (companyId === undefined || idOf(link.companyId) === companyId);
    const filter = {
      windows: { $elemMatch: { ...(contactId === undefined ? {} : { contactId: toBinary(contactId) }), ...(companyId === undefined ? {} : { companyId: toBinary(companyId) }) } },
      'legs.teamId': { $in: teams.map(toBinary) },
      productId: { $in: products.map(toBinary) },
    };
    const docs = await this.escalations.find(filter, { projection: { windows: 1 } });
    return [...new Set(docs.flatMap((doc) => doc.windows.filter(ofCustomer).map((link) => fromBinary(link.ticketId))))];
  }
}
