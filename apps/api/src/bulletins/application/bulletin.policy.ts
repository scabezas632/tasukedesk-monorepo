import { hasAtLeast, mayPublishBulletins } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { BulletinNotAllowedError } from '../domain/bulletin.errors.js';

const decide = (allowed: boolean): Result<void, BulletinNotAllowedError> => (allowed ? Ok(undefined) : Err(new BulletinNotAllowedError()));

/** ADR-0173 §9: who does what with the bulletins. The role is of the organization, never of a product. */
export class BulletinPolicy {
  /** Any role in Desk (the Lector included), a Publicador or the administrator; a role in Dojo alone does not. */
  mayRead(actor: ActorRef): Result<void, BulletinNotAllowedError> {
    return decide(actor.type === 'AGENT' && (actor.memberships.length > 0 || mayPublishBulletins(actor)));
  }

  /** A draft reaches nobody: any role in Desk but the Lector writes one. */
  mayDraft(actor: ActorRef): Result<void, BulletinNotAllowedError> {
    return decide(actor.type === 'AGENT' && (actor.memberships.some((m) => hasAtLeast(m.role, 'AGENT')) || mayPublishBulletins(actor)));
  }

  /** What the customers see: publishing, updating, correcting and closing. A personal access token never carries it. */
  mayPublish(actor: ActorRef): Result<void, BulletinNotAllowedError> {
    return decide(mayPublishBulletins(actor));
  }
}
