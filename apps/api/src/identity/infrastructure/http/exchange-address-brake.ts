import { Inject, Injectable } from '@nestjs/common';
import type { RateLimitDecision, RateLimiter } from '../../../shared/application/rate-limiter.js';
import { EXCHANGE_RATE_LIMITER } from '../../identity.tokens.js';
import { addressGroupOf } from './client-address.js';

/**
 * The coarse limit of the token exchange (docs/07), per client address (IPv6 by /64). It is a brake on garbage, not the budget of a login: the caller is a server (the panel BFF)
 * that logs every agent in from one address, so only the attempts whose token did NOT verify are counted (`recordFailure`), and the door shuts (`check`) once an address has
 * spent its allowance of them. The budget of an agent is its verified identity's (`ExchangeAgentToken`). The address is personal data: it is only a key, never logged or repeated.
 */
@Injectable()
export class ExchangeAddressBrake {
  constructor(@Inject(EXCHANGE_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  /** May this address knock? Counts nothing. */
  check(address: string | undefined): Promise<RateLimitDecision> {
    return this.limiter.peek(addressGroupOf(address));
  }

  /** One more token from this address that proved nobody. */
  async recordFailure(address: string | undefined): Promise<void> {
    await this.limiter.consume(addressGroupOf(address));
  }
}
