import { Inject, Injectable } from '@nestjs/common';
import type { RateLimitDecision, RateLimiter } from '../../../shared/application/rate-limiter.js';
import { EXCHANGE_ADDRESS_RATE_LIMITER } from '../../identity.tokens.js';
import { addressGroupOf } from './client-address.js';

/**
 * The coarse limit of the token exchange (docs/07), per client address (IPv6 by /64). It is a brake, not the budget of a login: the caller is a server (the panel BFF) that logs
 * every agent in from one address. So every attempt spends one unit up front (`admit`, atomically: a burst that starts together cannot get past the limit) and the unit is
 * given back (`refund`) only when the exchange ended with a token issued. Everything else keeps its unit: garbage, a provider outage, a verified identity no active agent holds, a
 * refusal of the budget of the identity. The budget of an agent is its verified identity's (`ExchangeAgentToken`). The address is personal data: it is only a key, never logged or repeated.
 */
@Injectable()
export class ExchangeAddressBrake {
  constructor(@Inject(EXCHANGE_ADDRESS_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  /** May this address knock? If so the attempt is counted, before anything else is done with it. */
  admit(address: string | undefined): Promise<RateLimitDecision> {
    return this.limiter.consume(addressGroupOf(address));
  }

  /** The attempt ended with a token issued: it was a login, not a knock, so its unit goes back. */
  refund(address: string | undefined): Promise<void> {
    return this.limiter.refund(addressGroupOf(address));
  }
}
