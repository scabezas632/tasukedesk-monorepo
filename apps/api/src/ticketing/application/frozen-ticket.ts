import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { FROZEN_PERSON, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import type { TicketListRow } from './ports/ticket-list.reader.js';
import type { TriageTicketRow } from './ports/triage-queue.reader.js';

/**
 * What an agent reads of a ticket whose data are frozen (ADR-0191 §5): its figures, which are what an erased one keeps too, and nothing of its person. The privacy officer reads it
 * as it is, and so does everybody any other ticket.
 */
export const shownTicket = (actor: ActorRef, ticket: TicketSnapshot): TicketSnapshot =>
  !isWithheldFrom(actor, ticket)
    ? ticket
    : {
        ...ticket,
        contactId: FROZEN_PERSON.id,
        contact: { companyId: null, displayName: FROZEN_PERSON.displayName, email: FROZEN_PERSON.email },
        subject: null,
        originalSubject: null,
        excerpt: '',
        systemContext: null,
        customFields: [],
        externalId: null, // the number it had in the other help desk leads to the same conversation there
        sla: ticket.sla === null || ticket.sla === undefined ? null : { ...ticket.sla, policyId: null }, // the terms of one company would name it
      };

/** The requester of a ticket that is not shown. */
const NOBODY = { contactId: FROZEN_PERSON.id, displayName: FROZEN_PERSON.displayName, companyId: null } as const;

/** The same, for a row of a list. */
export const shownRow = (actor: ActorRef, row: TicketListRow): TicketListRow => {
  if (!isWithheldFrom(actor, row)) return row;
  const figures: { -readonly [K in keyof TicketListRow]: TicketListRow[K] } = { ...row, contact: NOBODY, subject: null, excerpt: '', companyTagIds: [] };
  delete figures.importedFrom;
  delete figures.externalNumber; // it leads to the same conversation in the other help desk
  if (figures.customFields !== undefined) figures.customFields = [];
  return figures;
};

/** The same, for a row of the triage queue. */
export const shownTriageRow = (actor: ActorRef, row: TriageTicketRow): TriageTicketRow => (isWithheldFrom(actor, row) ? { ...row, contact: NOBODY, subject: null, excerpt: '' } : row);
