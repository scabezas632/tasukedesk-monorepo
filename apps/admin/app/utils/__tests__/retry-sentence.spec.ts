import { describe, expect, it } from 'vitest';
import { withRetryAfter } from '../retry-sentence';

const t = (key: string, params?: Record<string, unknown>): string => `${key}(${String(params?.seconds)})`;

describe('withRetryAfter', () => {
  it('is the reason alone when there is no wait', () => {
    expect(withRetryAfter('Too many attempts.', undefined, t)).toBe('Too many attempts.');
  });

  it('adds the wait after the reason with exactly one space between them', () => {
    expect(withRetryAfter('Too many attempts.', 30, t)).toBe('Too many attempts. errors.retryAfter(30)');
  });

  it('says a wait of zero seconds too', () => {
    expect(withRetryAfter('Too many attempts.', 0, t)).toBe('Too many attempts. errors.retryAfter(0)');
  });
});
