import { isTenantAdmin, mayPublishBulletins } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MonitoringNotAllowedError } from '../domain/monitoring.errors.js';

const decide = (allowed: boolean): Result<void, MonitoringNotAllowedError> => (allowed ? Ok(undefined) : Err(new MonitoringNotAllowedError()));

/** Pure (ADR-0173 §9): who sees the monitoring, who says what each service affects, and who connects a tool. Roles come from Tasuke, never from a token (golden rule 9). */
export class MonitoringPolicy {
  /** Who publishes: a Publicador or the administrator of the organization. */
  mayRead(actor: ActorRef): Result<void, MonitoringNotAllowedError> {
    return decide(mayPublishBulletins(actor));
  }

  /** Who publishes, too: they know what a customer notices when a service fails, and what they say only prepares a bulletin. */
  mayAssign(actor: ActorRef): Result<void, MonitoringNotAllowedError> {
    return decide(mayPublishBulletins(actor));
  }

  /** The administrator only, and never through a personal access token: a connection has a credential. */
  mayConnect(actor: ActorRef): Result<void, MonitoringNotAllowedError> {
    return decide(isTenantAdmin(actor));
  }
}
