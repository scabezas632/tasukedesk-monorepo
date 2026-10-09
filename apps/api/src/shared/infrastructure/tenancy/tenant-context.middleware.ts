import { Inject, Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import { TENANT_CONTEXT } from './tenancy.tokens.js';
import type { TenantContext } from './tenant-context.js';

/** Opens the EMPTY tenant holder of every request (ADR-0030): the guard that authenticates the caller fills it, and until then nothing can read a tenant. */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  constructor(@Inject(TENANT_CONTEXT) private readonly tenants: TenantContext) {}

  use(_request: unknown, _response: unknown, next: () => void): void {
    this.tenants.open(next);
  }
}
