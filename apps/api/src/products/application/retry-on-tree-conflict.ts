import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';

/** How many times a write on the topic tree of a product loads, decides and saves before it answers the conflict (409). */
export const TOPIC_TREE_ATTEMPTS = 3;

/**
 * The topics of a product are one aggregate (ADR-0042), so two admins writing on the same product meet on its version even when their changes do not touch each other. Every
 * attempt is a unit of work of its own that loads the tree again and decides again on what it reads (the rules are checked against the newer tree, never skipped), so retrying
 * is safe; only a `ConcurrencyError` is retried, and at most `TOPIC_TREE_ATTEMPTS` times. Any other outcome is answered as it is. The conflict need not be the tree's: one on
 * any aggregate the attempt writes (`DeleteTopic` also writes the product, quick replies and rules) is retried the same way, since the attempt rolls back as a whole.
 */
export async function retryOnTreeConflict<T, E>(attempt: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
  for (let attempts = 1; ; attempts += 1) {
    const result = await attempt();
    if (result.isOk() || attempts >= TOPIC_TREE_ATTEMPTS || !(result.unwrapErr() instanceof ConcurrencyError)) return result;
  }
}
