import mongoose from 'mongoose';

let configured = false;

/**
 * Process-wide Mongoose settings. Idempotent: safe to call from the connection provider and from tests.
 *
 * `transactionAsyncLocalStorage` makes every model call made inside `connection.transaction()` use that
 * transaction's session through AsyncLocalStorage, so repositories never pass sessions around and the
 * application layer never sees one. It is global to the Mongoose instance, which is fine while the app
 * holds a single connection; a second connection would need explicit sessions.
 */
export function configureMongoose(): void {
  if (configured) return;
  mongoose.set('transactionAsyncLocalStorage', true);
  configured = true;
}

/**
 * Snapshot reads and majority writes for every Tasuke transaction (outbox-inbox). Transient failures are
 * retried by the driver (see MongoTransactionRunner).
 */
export const TX_OPTIONS = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
} as const;
