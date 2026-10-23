import type { CannedResponseAttachmentCopier, CannedResponseFileCopy, CannedResponseFileToCopy } from '../../canned-responses/application/ports/canned-response-attachment.copier.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CopyIntoPendingAttachment } from '../application/copy-into-pending-attachment.js';
import type { TicketAccessPolicy } from '../application/ticket-access.policy.js';
import { ATTACHMENT_TYPES } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

const isAttachmentType = (type: string): type is AttachmentType => (ATTACHMENT_TYPES as readonly string[]).includes(type);

/**
 * Implements the canned-responses port (ADR-0078 §7): a quick reply's files become PENDING uploads of the ticket, tied to the agent who inserts them, through
 * `CopyIntoPendingAttachment` (the copy the common reply makes too). Only whoever may upload on the ticket gets copies, the rule of an upload (ADR-0063 §7: the
 * owner team, a supervisor of the product, the current assignee); anybody else, and a ticket that is not there, gets none. A file whose bytes are gone (or whose
 * type ticketing no longer knows) is reported not available; the others are still copied.
 */
export class TicketingCannedResponseAttachmentCopier implements CannedResponseAttachmentCopier {
  constructor(
    private readonly tickets: Pick<TicketRepository, 'findById'>,
    private readonly access: TicketAccessPolicy,
    private readonly copier: CopyIntoPendingAttachment,
    private readonly ids: IdGenerator,
  ) {}

  async copyIntoTicket(actor: ActorRef, ticketId: string, files: readonly CannedResponseFileToCopy[]): Promise<readonly CannedResponseFileCopy[]> {
    const refusedAll = (): CannedResponseFileCopy[] => files.map((file) => ({ fileId: file.id, copied: false, reason: 'UPLOAD_NOT_ALLOWED' }));
    const id = canonicalUuid(ticketId);
    if (id === undefined || actor.type !== 'AGENT') return refusedAll();
    const found = await this.tickets.findById(id);
    if (found.isNone()) return refusedAll();
    const ticket = found.unwrap();
    const worker = this.access.workerOf(actor, ticket);
    if (worker.isNone() || worker.unwrap() !== 'AGENT') return refusedAll();
    const copies: CannedResponseFileCopy[] = [];
    for (const file of files) {
      if (!isAttachmentType(file.type)) {
        copies.push({ fileId: file.id, copied: false, reason: 'NOT_AVAILABLE' });
        continue;
      }
      const copyId = this.ids.next();
      const copied = await this.copier.execute({
        tenantId: actor.tenantId,
        copyId,
        ticketId: ticket.id,
        agentId: actor.agentId,
        source: { storeId: file.id, filename: file.filename, type: file.type, size: file.size, sha256: file.sha256, scanStatus: file.scanStatus },
      });
      copies.push(copied.isOk() ? { fileId: file.id, copied: true, attachmentId: copyId } : { fileId: file.id, copied: false, reason: 'NOT_AVAILABLE' });
    }
    return copies;
  }
}
