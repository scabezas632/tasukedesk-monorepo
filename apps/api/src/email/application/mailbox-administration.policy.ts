import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MailboxAdministrationNotAllowedError } from '../domain/email.errors.js';

/**
 * Who manages a support mailbox (ADR-0048 §2): the organization's administrator (`TENANT_ADMIN`), or a `PRODUCT_ADMIN` of the mailbox's product. The default
 * mailbox has no product, so only the administrator. Roles come from Tasuke, never from a token (golden rule 9).
 */
export function canManageMailbox(actor: ActorRef, productId: string | null): Result<void, MailboxAdministrationNotAllowedError> {
  if (actor.type !== 'AGENT') return Err(new MailboxAdministrationNotAllowedError());
  if (actor.tenantAdmin) return Ok(undefined);
  if (productId === null) return Err(new MailboxAdministrationNotAllowedError());
  const role = roleIn(actor, productId);
  return role.isSome() && hasAtLeast(role.unwrap(), 'PRODUCT_ADMIN') ? Ok(undefined) : Err(new MailboxAdministrationNotAllowedError());
}

/**
 * Whether the actor manages any mailbox at all, or could (the gate of the list): the organization's administrator, or a `PRODUCT_ADMIN` of some product. The
 * same rule as `canManageMailbox`, asked of every product the actor has a role in.
 */
export function canAdministerMailboxes(actor: ActorRef): Result<void, MailboxAdministrationNotAllowedError> {
  if (actor.type === 'AGENT' && (actor.tenantAdmin || actor.memberships.some((membership) => canManageMailbox(actor, membership.productId).isOk()))) return Ok(undefined);
  return Err(new MailboxAdministrationNotAllowedError());
}

/** Whether the actor sees a mailbox in the list: the ones it manages. */
export const seesMailbox = (actor: ActorRef, productId: string | null): boolean => canManageMailbox(actor, productId).isOk();
