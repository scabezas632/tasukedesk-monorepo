import { isTenantAdmin, mayPublishBulletins } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';

/** Pure (ADR-0173 §9): who reads the components, and who defines them and where they are seen. Roles come from Tasuke, never from a token (golden rule 9). */
export class ServiceCatalogPolicy {
  /** Any role in Desk (the Lector included), a Publicador or the administrator; a role in Dojo alone does not. */
  mayRead(actor: ActorRef): Result<void, ServiceCatalogNotAllowedError> {
    return actor.type === 'AGENT' && (actor.memberships.length > 0 || mayPublishBulletins(actor)) ? Ok(undefined) : Err(new ServiceCatalogNotAllowedError());
  }

  /** The administrator of the organization only. */
  mayDefine(actor: ActorRef): Result<void, ServiceCatalogNotAllowedError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new ServiceCatalogNotAllowedError());
  }
}
