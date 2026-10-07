import { Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../domain/identity.errors.js';
import { ExchangeAddressBrake } from './exchange-address-brake.js';

/**
 * Shuts the door of the token exchange (docs/07) to an address that already sent too many garbage tokens: the one endpoint anyone can reach before authenticating, where each
 * attempt can cost a key set fetch. On Express the body parser middleware has already run when a guard does (a body that is not JSON is a 400 before this point), but the body
 * is not validated, the token not read and nothing verified, so a refused request costs a counter lookup. It only decides who may knock: authentication stays in the use
 * case and the guards (golden rule 9). The address is personal data: never logged or repeated; the refusal is a constant event and a 429 problem with `Retry-After`
 * (RFC 6585, RFC 9110). What counts against an address is decided by the controller, after the token was verified (`ExchangeAddressBrake.recordFailure`).
 */
@Injectable()
export class ExchangeRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(ExchangeRateLimitGuard.name);

  constructor(private readonly brake: ExchangeAddressBrake) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string }>();
    const decision = await this.brake.check(request.ip);
    if (decision.allowed) return true;
    this.logger.warn('token_exchange_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
