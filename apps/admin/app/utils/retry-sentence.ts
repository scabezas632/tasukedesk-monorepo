type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * A failure's reason followed by how long to wait before trying again (`errors.retryAfter`), when the BFF passed on a `Retry-After`. The wait is its own sentence after the
 * reason, so the space between them is written here, once: in a template it would be whitespace that Vue condenses, and each screen used to write it by hand.
 */
export function withRetryAfter(reason: string, retryAfterSeconds: number | undefined, t: Translate): string {
  return retryAfterSeconds === undefined ? reason : `${reason} ${t('errors.retryAfter', { seconds: retryAfterSeconds })}`;
}
