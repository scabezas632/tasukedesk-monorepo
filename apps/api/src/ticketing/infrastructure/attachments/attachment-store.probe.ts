import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { ReadinessProbe } from '../../../shared/application/readiness-probe.js';
import type { Clock } from '../../../shared/kernel/clock.js';

/** A store that can prove it works with the permissions it has: write, read back and delete an object of its own. */
export interface AttachmentStoreProbe {
  probe(): Promise<void>;
}

/**
 * Why the attachment store is not usable. `code` is a stable, safe classification (the readiness log keeps it); the message names the bucket and the missing
 * permission, for the operator, and never holds personal data or a credential.
 */
export class AttachmentStoreProbeError extends Error {
  /** The permission the role lacks (`s3:PutObject`), when the store said "denied". */
  readonly permission: string | undefined;

  constructor(
    readonly code: string,
    message: string,
    options: { readonly permission?: string; readonly cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.permission = options.permission;
    this.name = 'AttachmentStoreProbeError';
  }
}

/** How long a passed probe vouches for the store, so the readiness route (polled every few seconds) does not write an object each time. */
export const PROBE_VALIDITY_MS = 5 * 60_000;

/** How long the probe waits for the store: a store that does not answer (a black-holed endpoint) makes the API not ready, never a readiness call that hangs. */
export const PROBE_TIMEOUT_MS = 5000;

/** `probe()`, or a timeout error once `timeoutMs` passed; the timer never keeps the process alive. */
async function withTimeout(probe: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AttachmentStoreProbeError('ATTACHMENT_STORE_TIMEOUT', `The attachment store did not answer its probe within ${String(timeoutMs)} ms`)), timeoutMs);
    timer.unref();
  });
  try {
    await Promise.race([probe, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The attachment store in the readiness of the API: the probe runs at boot and again on a readiness check once its last success is older than
 * `PROBE_VALIDITY_MS`; until it passes, readiness answers 503. A store that does not answer within `PROBE_TIMEOUT_MS` fails it with
 * `ATTACHMENT_STORE_TIMEOUT`. Its failure is logged with the precise message (which permission is missing), once per
 * different failure, so a pod that is not ready says why.
 */
export class AttachmentStoreReadiness implements ReadinessProbe {
  private passedAt: number | undefined;
  private lastFailure: string | undefined;
  private last: 'PASSED' | 'FAILED' | undefined;

  constructor(
    private readonly store: AttachmentStoreProbe,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
    private readonly options: { readonly timeoutMs: number } = { timeoutMs: PROBE_TIMEOUT_MS },
  ) {}

  async check(): Promise<void> {
    const now = this.clock.now().getTime();
    if (this.passedAt !== undefined && now - this.passedAt < PROBE_VALIDITY_MS) return;
    try {
      const probe = this.store.probe();
      probe.catch(() => undefined); // a probe abandoned by the timeout may still fail later: nobody waits for it
      await withTimeout(probe, this.options.timeoutMs);
    } catch (error) {
      this.passedAt = undefined;
      const failure = error instanceof AttachmentStoreProbeError ? error : new AttachmentStoreProbeError('ATTACHMENT_STORE_UNAVAILABLE', 'The attachment store failed its probe', { cause: error });
      if (failure.message !== this.lastFailure) this.logger.warn('attachment_store_probe_failed', { code: failure.code, ...(failure.permission === undefined ? {} : { permission: failure.permission }) });
      this.lastFailure = failure.message;
      this.last = 'FAILED';
      throw failure;
    }
    if (this.lastFailure !== undefined) this.logger.info('attachment_store_probe_passed', {});
    this.passedAt = now;
    this.lastFailure = undefined;
    this.last = 'PASSED';
  }

  /** How the last probe ended; `undefined` before the first one. The gauge of the operational metrics reads it (SP-14). */
  lastOutcome(): 'PASSED' | 'FAILED' | undefined {
    return this.last;
  }
}
