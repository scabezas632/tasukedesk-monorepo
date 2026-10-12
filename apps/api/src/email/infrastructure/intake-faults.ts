import type { IntakeFaults } from '../application/ports/intake-failure.store.js';

/** What the Mongo driver, Node's network and `fetch` throw on an outage: the poll waits, nothing is counted against a message. */
const TRANSIENT_NAMES: ReadonlySet<string> = new Set([
  'MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoServerSelectionError', 'MongoNotConnectedError', 'MongoTopologyClosedError', 'MongoPoolClearedError',
  'MongoWaitQueueTimeoutOutError', 'MongoOperationTimeoutError', 'TimeoutError', 'AbortError',
]);
const TRANSIENT_LABELS = ['TransientTransactionError', 'RetryableWriteError', 'ResetPool'] as const;
const TRANSIENT_CODES: ReadonlySet<string> = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

/** `IntakeFaults` over the errors of the infrastructure, looking through `cause` (a wrapped driver error is still an outage). */
export class InfrastructureIntakeFaults implements IntakeFaults {
  isTransient(error: unknown): boolean {
    for (let current: unknown = error, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth += 1) {
      if (TRANSIENT_NAMES.has(current.name)) return true;
      const labelled = current as Error & { hasErrorLabel?: (label: string) => boolean; code?: unknown };
      if (typeof labelled.hasErrorLabel === 'function' && TRANSIENT_LABELS.some((label) => labelled.hasErrorLabel?.(label) === true)) return true;
      if (typeof labelled.code === 'string' && TRANSIENT_CODES.has(labelled.code)) return true;
    }
    return false;
  }
}
