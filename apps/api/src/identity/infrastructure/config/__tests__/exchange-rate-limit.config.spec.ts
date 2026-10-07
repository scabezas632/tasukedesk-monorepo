import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_EXCHANGE_RATE_LIMITS, parseExchangeRateLimitEnv } from '../exchange-rate-limit.config.js';

/** The numbers docs/07 and the auth skill state for the token exchange: this is the gate between them and the code the module builds. */
describe('parseExchangeRateLimitEnv (docs/07)', () => {
  it('defaults to 30 exchanges per verified identity and 600 per client address, each per 60 seconds', () => {
    expect(parseExchangeRateLimitEnv({})).toEqual({
      identity: { limit: 30, windowSeconds: 60, maxKeys: 10_000 },
      address: { limit: 600, windowSeconds: 60, maxKeys: 10_000 },
    });
    expect(parseExchangeRateLimitEnv({})).toEqual(DEFAULT_EXCHANGE_RATE_LIMITS);
  });

  it('reads every number from the environment, blank values meaning the default', () => {
    expect(
      parseExchangeRateLimitEnv({
        EXCHANGE_RATE_LIMIT_IDENTITY: '5',
        EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS: '120',
        EXCHANGE_RATE_LIMIT_ADDRESS: '1000',
        EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS: '  ',
      }),
    ).toEqual({ identity: { limit: 5, windowSeconds: 120, maxKeys: 10_000 }, address: { limit: 1000, windowSeconds: 60, maxKeys: 10_000 } });
  });

  it.each([
    ['EXCHANGE_RATE_LIMIT_IDENTITY', '0'],
    ['EXCHANGE_RATE_LIMIT_IDENTITY', '-3'],
    ['EXCHANGE_RATE_LIMIT_IDENTITY', '1.5'],
    ['EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS', 'soon'],
    ['EXCHANGE_RATE_LIMIT_ADDRESS', '100000000'],
    ['EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS', '86401'],
  ])('fails the boot, naming only the variable, when %s is %s', (name, value) => {
    let thrown: unknown;
    try {
      parseExchangeRateLimitEnv({ [name]: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidEnvironmentError);
    expect((thrown as InvalidEnvironmentError).variables).toEqual([name]);
    expect((thrown as Error).message).not.toContain(value);
  });
});
