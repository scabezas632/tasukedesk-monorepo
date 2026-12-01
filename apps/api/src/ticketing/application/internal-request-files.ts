import type { Attachment } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { DeliveryStatus } from '../domain/message.js';
import type { Message } from '../domain/message.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import type { AttachmentView } from './get-ticket.js';

/**
 * ADR-0110 §5: the origin side reads the conversation of a dependent ticket as its requester, its customer, reads it (ADR-0049 §4): a PUBLIC message, of the
 * agents' replies only one that was SENT (golden rules 2 and 4), and never a copy of the origin's own conversation (ADR-0125 §1: it is already in «Cliente»).
 * The one rule for the messages the tab shows and for the files it hands over, so the two never drift apart.
 */
export function isRequesterMessage(message: Message, dependentTicketId: string): boolean {
  if (message.ticketId !== dependentTicketId || message.visibility !== MessageVisibility.PUBLIC || message.copiedFrom !== undefined) return false;
  return message.deliveryStatus === undefined || message.deliveryStatus === DeliveryStatus.SENT;
}

/** A file of such a message the requester side sees, as the customer would: never a derived one (agents only, ADR-0048 §6) nor one the scanner holds back. */
export const isRequesterFile = (file: Attachment, message: Message): boolean =>
  file.toSnapshot().messageId === message.id && message.attachmentIds.includes(file.id) && file.isAvailable && !file.isDerived;

/** The files of `messages` the requester side sees (one query for all), each message's in the order it was given, as the customer's view of a ticket lists them. */
export async function requesterFilesOf(attachments: AttachmentRepository, messages: readonly Message[]): Promise<(message: Message) => AttachmentView[]> {
  const withFiles = messages.filter((message) => message.attachmentIds.length > 0);
  const rows = withFiles.length === 0 ? [] : await attachments.findByMessages(withFiles.map((message) => message.id));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (message) =>
    message.attachmentIds.flatMap((id) => {
      const row = byId.get(id);
      if (row === undefined || !isRequesterFile(row, message)) return [];
      const { filename, size, scanStatus, expiredAt } = row.toSnapshot();
      return [{ id: row.id, filename, expiredAt, contentType: row.contentType, size, scanStatus }];
    });
}
