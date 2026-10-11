import { Global, Module, RequestMethod } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { ConfigType } from '@nestjs/config';
import { ActorTenantInterceptor } from './actor-tenant.interceptor.js';
import { HostedRequestTenant, SingleTenantRequestTenant } from './request-tenant.js';
import type { RequestTenant } from './request-tenant.js';
import { tenancyConfig, TenancyMode } from './tenancy.config.js';
import { REQUEST_TENANT, TENANT_CONTEXT } from './tenancy.tokens.js';
import { TenantContext } from './tenant-context.js';
import { TenantContextMiddleware } from './tenant-context.middleware.js';

/** The `RequestTenant` of the configured mode. */
function requestTenantOf(config: ConfigType<typeof tenancyConfig>, tenants: TenantContext): RequestTenant {
  switch (config.mode) {
    case TenancyMode.SINGLE:
      return new SingleTenantRequestTenant(tenants);
    case TenancyMode.HOSTED:
      return new HostedRequestTenant();
  }
}

/**
 * The tenant of the work in progress (ADR-0030). Global: the guards of every context stamp it, and the dispatcher and the seeders run inside it.
 * Its middleware opens the empty holder of every request, before any guard runs, and its interceptor checks every actor the guards left against it.
 * `TENANCY_MODE` (default `single`; `hosted`, S9) decides what a request that names no organization belongs to.
 */
@Global()
@Module({
  imports: [ConfigModule.forFeature(tenancyConfig)],
  providers: [
    { provide: TENANT_CONTEXT, useFactory: () => new TenantContext() },
    { provide: REQUEST_TENANT, useFactory: requestTenantOf, inject: [tenancyConfig.KEY, TENANT_CONTEXT] },
    TenantContextMiddleware,
    // After the guards, before any handler: an actor a guard left on the request belongs to the tenant it stamped, reads included.
    { provide: APP_INTERCEPTOR, useClass: ActorTenantInterceptor },
  ],
  exports: [TENANT_CONTEXT, REQUEST_TENANT],
})
export class TenantContextModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TenantContextMiddleware).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
