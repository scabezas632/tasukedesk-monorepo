import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MailboxNotFoundError } from '../domain/email.errors.js';
import type { SupportMailbox } from '../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import { canManageMailbox } from './mailbox-administration.policy.js';

/**
 * The mailbox `mailboxId` names, for an actor that manages it. Unknown, not an id, or not the actor's to manage: "not found", one answer for all, so nobody
 * learns which mailboxes another product has.
 */
export async function loadManagedMailbox(mailboxes: SupportMailboxRepository, actor: ActorRef, mailboxId: string): Promise<Result<SupportMailbox, MailboxNotFoundError>> {
  const id = canonicalUuid(mailboxId);
  if (id === undefined) return Err(new MailboxNotFoundError());
  const found = await mailboxes.findById(id);
  if (found.isNone() || canManageMailbox(actor, found.unwrap().productId).isErr()) return Err(new MailboxNotFoundError());
  return Ok(found.unwrap());
}
