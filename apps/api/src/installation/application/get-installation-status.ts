import { InsufficientRoleError, RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { DiagnosisFinding, InstallationDiagnosis } from './ports/installation-diagnosis.js';

/** How long one run of the diagnosis answers every request: its probes reach the network and open a second connection, so a page reload must not run them again. */
export const INSTALLATION_STATUS_TTL_MS = 30_000;

export interface InstallationStatusView {
  readonly checkedAt: Date;
  /** The worst outcome: `fail` when any check failed, `warn` when any warned, else `ok` (skipped checks never count, as in `doctor`). */
  readonly summary: 'ok' | 'warn' | 'fail';
  readonly findings: readonly DiagnosisFinding[];
}

function summaryOf(findings: readonly DiagnosisFinding[]): InstallationStatusView['summary'] {
  if (findings.some((item) => item.status === 'fail')) return 'fail';
  return findings.some((item) => item.status === 'warn') ? 'warn' : 'ok';
}

/**
 * The diagnosis, run at most once per `ttlMs`: every request within the window gets the same answer, and requests that arrive while it runs wait for that one run. A run
 * that fails is not kept: the next request runs it again.
 */
export class CachedInstallationDiagnosis {
  private cached: InstallationStatusView | undefined;
  private running: Promise<InstallationStatusView> | undefined;

  constructor(
    private readonly diagnosis: InstallationDiagnosis,
    private readonly clock: Clock,
    private readonly ttlMs = INSTALLATION_STATUS_TTL_MS,
  ) {}

  current(): Promise<InstallationStatusView> {
    const now = this.clock.now().getTime();
    if (this.cached !== undefined && now - this.cached.checkedAt.getTime() < this.ttlMs) return Promise.resolve(this.cached);
    this.running ??= this.diagnosis
      .run()
      .then((findings) => {
        this.cached = { checkedAt: this.clock.now(), summary: summaryOf(findings), findings };
        return this.cached;
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }
}

export interface GetInstallationStatusQuery {
  readonly actor: ActorRef;
}

/**
 * ADR-0052 §5: the state of the self-hosted installation for its «Instalación» page: the checks of `doctor` (configuration, MongoDB and its replica set, migrations, the
 * attachment store, sign-in providers with their redirect URIs, PUBLIC_URL, the Gmail client and the mailboxes by status), with codes, causes and fixes, never a secret.
 * The organization's administrator only (TENANT_ADMIN), decided before anything runs; each administrator has a request budget (the diagnosis itself is cached).
 */
export class GetInstallationStatus {
  constructor(
    private readonly diagnosis: CachedInstallationDiagnosis,
    private readonly limiter: RateLimiter,
  ) {}

  async execute(query: GetInstallationStatusQuery): Promise<Result<InstallationStatusView, InsufficientRoleError | RateLimitedError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const decision = await this.limiter.consume(`installation-status:${actor.agentId}`);
    if (!decision.allowed) return Err(new RateLimitedError(decision.retryAfterSeconds));
    return Ok(await this.diagnosis.current());
  }
}
