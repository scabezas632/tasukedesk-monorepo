/**
 * Thrown by an event handler (or the adapter under it) when retrying cannot help: the write is rejected for
 * a reason that stays true on every attempt. The dispatcher fails the event at once instead of burning its
 * retries. The message is static and the optional `code` a classification (never a driver message), so it
 * is safe to store and log (golden rule 7); the underlying error rides along as `cause` and is never logged.
 */
export class PermanentHandlerError extends Error {
  constructor(
    message: string,
    readonly code?: string | number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PermanentHandlerError';
  }
}
