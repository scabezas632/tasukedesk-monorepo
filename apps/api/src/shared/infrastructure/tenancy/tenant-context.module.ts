import { Global, Module, RequestMethod } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { SingleTenantRequestTenant } from './request-tenant.js';
import { REQUEST_TENANT, TENANT_CONTEXT } from './tenancy.tokens.js';
import { TenantContext } from './tenant-context.js';
import { TenantContextMiddleware } from './tenant-context.middleware.js';

/**
 * The tenant of the work in progress (ADR-0030). Global: the guards of every context stamp it, and the dispatcher and the seeders run inside it.
 * Its middleware opens the empty holder of every request, before any guard runs.
 */
@Global()
@Module({
  providers: [
    { provide: TENANT_CONTEXT, useFactory: () => new TenantContext() },
    { provide: REQUEST_TENANT, useFactory: (tenants: TenantContext) => new SingleTenantRequestTenant(tenants), inject: [TENANT_CONTEXT] },
    TenantContextMiddleware,
  ],
  exports: [TENANT_CONTEXT, REQUEST_TENANT],
})
export class TenantContextModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TenantContextMiddleware).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
