import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT, parseSignInOptionsRateLimitEnv } from '../sign-in-options-rate-limit.config.js';

/** F73: the per-address limit of the login page's sign-in options, a configuration of its own (not the exchange's), with a lenient default. */
describe('parseSignInOptionsRateLimitEnv (F73)', () => {
  it('defaults to 1200 loads a minute per address when nothing is set or the values are blank', () => {
    expect(DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT).toEqual({ limit: 1200, windowSeconds: 60, maxKeys: 10_000 });
    expect(parseSignInOptionsRateLimitEnv({})).toEqual(DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT);
    expect(parseSignInOptionsRateLimitEnv({ SIGN_IN_OPTIONS_RATE_LIMIT: ' ', SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS: '' })).toEqual(DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT);
  });

  it('reads the limit and the window', () => {
    expect(parseSignInOptionsRateLimitEnv({ SIGN_IN_OPTIONS_RATE_LIMIT: '6000', SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS: '30' })).toEqual({ limit: 6000, windowSeconds: 30, maxKeys: 10_000 });
  });

  it.each([
    [{ SIGN_IN_OPTIONS_RATE_LIMIT: '0' }, ['SIGN_IN_OPTIONS_RATE_LIMIT']],
    [{ SIGN_IN_OPTIONS_RATE_LIMIT: 'many' }, ['SIGN_IN_OPTIONS_RATE_LIMIT']],
    [{ SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS: '86401' }, ['SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS']],
    [{ SIGN_IN_OPTIONS_RATE_LIMIT: '1.5', SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS: '-1' }, ['SIGN_IN_OPTIONS_RATE_LIMIT', 'SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS']],
  ])('fails the boot for %j, naming the variables only', (env, variables) => {
    expect(() => parseSignInOptionsRateLimitEnv(env)).toThrow(new InvalidEnvironmentError(variables));
  });
});
