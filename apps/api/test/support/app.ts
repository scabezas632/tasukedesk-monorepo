import { randomUUID } from 'node:crypto';
import type { DynamicModule, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import type { CustomerTokenVerifier } from '../../src/contacts/application/ports/customer-token.verifier.js';
import { CUSTOMER_TOKEN_VERIFIER } from '../../src/contacts/contacts.tokens.js';
import { configureApp } from '../../src/configure-app.js';
import { mongoConfig } from '../../src/config/mongo.config.js';
import type { BootstrapAdminConfig } from '../../src/identity/infrastructure/bootstrap-admin.seeder.js';
import type { ExternalTokenVerifier } from '../../src/identity/application/ports/agent-tokens.js';
import { EXCHANGE_IDENTITY_RATE_LIMITER, EXCHANGE_ADDRESS_RATE_LIMITER, EXTERNAL_TOKEN_VERIFIER, SESSION_REFRESH_RATE_LIMITER } from '../../src/identity/identity.tokens.js';
import { agentAuthConfig } from '../../src/identity/infrastructure/config/agent-auth.config.js';
import { agentSessionConfig, DEFAULT_AGENT_SESSION_CONFIG } from '../../src/identity/infrastructure/config/agent-session.config.js';
import type { AgentSessionConfig } from '../../src/identity/infrastructure/config/agent-session.config.js';
import type { AgentAuthConfig } from '../../src/identity/infrastructure/config/agent-auth.config.js';
import { bootstrapAdminConfig } from '../../src/identity/infrastructure/config/bootstrap-admin.config.js';
import { UnlimitedRateLimiter } from '../fakes/fake-rate-limiter.js';
import { uriForDatabase } from './mongo-uri.js';
import { PROBLEM_TYPE_BASE_URI } from '../../src/shared/infrastructure/http/problem-type-base-uri.js';
import { DEFAULT_DISPATCHER_CONFIG } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import type { DispatcherConfig } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { DISPATCHER_CONFIG } from '../../src/shared/infrastructure/messaging/messaging.tokens.js';
import { CLOCK, ID_GENERATOR } from '../../src/shared/shared.tokens.js';
import type { RateLimiter } from '../../src/shared/application/rate-limiter.js';
import type { Clock } from '../../src/shared/kernel/clock.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';
import type { RequestTenant } from '../../src/shared/infrastructure/tenancy/request-tenant.js';
import { tenancyConfig, TenancyMode } from '../../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../src/shared/infrastructure/tenancy/tenancy.config.js';
import { REQUEST_TENANT, TENANT_CONTEXT } from '../../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { TEST_TENANT_ID } from './tenant.js';

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly dbName: string;
  /**
   * Typed lookup of a provider of any module (strict: false). Every method called on it runs inside the test tenant (ADR-0030): a test that calls a
   * use case or a store directly does what a guard does for a request. `app.get` gives the bare provider.
   */
  get<T>(token: symbol | Type<T>): T;
  /** Closes the app and drops the database of this test file. */
  close(): Promise<void>;
}

/** The server secret of the session tokens in tests: fixed, so a token derived in one test app is the same in another. */
export const TEST_SESSION_TOKEN_SECRET = Buffer.alloc(32, 0x5a);

export interface TestAppOptions {
  /** Extra modules imported next to the AppModule (test-only contexts). */
  readonly imports?: Array<Type | DynamicModule>;
  /** Extra controllers (probes that throw on purpose). */
  readonly controllers?: Type[];
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  /** Replaces the URI of the shared in-memory replica set (for unreachable-database tests). */
  readonly uri?: string;
  readonly serverSelectionTimeoutMs?: number;
  /**
   * The first-admin bootstrap. Left out: disabled, whatever the process environment holds (tests never depend on
   * it). `'process-env'` reads the real variables, to test the boot failures.
   */
  readonly bootstrapAdmin?: BootstrapAdminConfig | 'process-env';
  /** Agent identity providers and signing key. Left out: token exchange disabled, whatever the process environment holds. */
  readonly agentAuth?: AgentAuthConfig;
  /** Replaces the verifier built from `agentAuth.providers` (tests verify against local keys: no network). */
  readonly externalTokenVerifier?: ExternalTokenVerifier;
  /** The per-address brake of `POST /v1/auth/exchange`. Left out: nobody is limited (a file that exchanges many tokens would otherwise meet a window that never ends on a fake clock). */
  readonly exchangeAddressRateLimiter?: RateLimiter;
  /** The per-verified-identity budget of `POST /v1/auth/exchange`. Left out: nobody is limited. */
  readonly exchangeIdentityRateLimiter?: RateLimiter;
  /** The life and the refresh budget of the panel sessions (ADR-0040). Left out: the defaults, with nobody limited. */
  readonly agentSession?: Partial<AgentSessionConfig>;
  /** The refresh budget of one session. Left out: nobody is limited. */
  readonly sessionRefreshRateLimiter?: RateLimiter;
  /** The hops whose `X-Forwarded-For` is believed (`TRUSTED_PROXIES`). Left out: none, whatever the process environment holds. */
  readonly trustedProxies?: readonly string[];
  /** Replaces the verifier of customer tokens (tests verify against local keys: no network). */
  readonly customerTokenVerifier?: CustomerTokenVerifier;
  /**
   * Overrides parts of the in-process dispatcher's configuration. A test about WHICH event wakes the loop slows the
   * idle poll down (`idleMs`) instead of racing it with a timeout that a loaded machine can exceed.
   */
  readonly dispatcher?: Partial<DispatcherConfig>;
  /** The tenancy configuration (`TENANCY_MODE`, `TENANT_RESERVED_SLUGS`). Left out: single mode with no extra reserved subdomains, whatever the process environment holds. */
  readonly tenancy?: Partial<TenancyConfig>;
  /** Replaces the `RequestTenant` of the configured mode (ADR-0030), built over the app's own `TenantContext`: a test proves WHICH tenant a route stamps, or what a failed stamp answers. */
  readonly requestTenant?: (tenants: TenantContext) => RequestTenant;
}

/** `provider` with every method run inside the test tenant of the app's real (fail-closed) TenantContext. */
function inTestTenant<T>(provider: T, tenants: TenantContext): T {
  if (typeof provider !== 'object' || provider === null) return provider;
  return new Proxy(provider, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => tenants.run(TEST_TENANT_ID, () => (value as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
}

/** The URI of the shared replica set pointing at one database. */
export const uriFor = (dbName: string): string => uriForDatabase(inject('mongoUri'), dbName);

/**
 * The real AppModule over its own database of the in-memory replica set. Config is replaced through the
 * typed provider, so the test never touches the process environment.
 */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const dbName = `e2e_${randomUUID().replaceAll('-', '')}`;
  let builder = Test.createTestingModule({ imports: [AppModule, ...(options.imports ?? [])], controllers: options.controllers ?? [] })
    .overrideProvider(mongoConfig.KEY)
    .useValue({ uri: options.uri ?? uriFor(dbName), serverSelectionTimeoutMs: options.serverSelectionTimeoutMs ?? 5000 })
    .overrideProvider(PROBLEM_TYPE_BASE_URI)
    .useValue('https://desk.example.com/problems');
  if (options.bootstrapAdmin !== 'process-env') builder = builder.overrideProvider(bootstrapAdminConfig.KEY).useValue({ admin: options.bootstrapAdmin });
  builder = builder.overrideProvider(agentSessionConfig.KEY).useValue({ ...DEFAULT_AGENT_SESSION_CONFIG, tokenSecret: TEST_SESSION_TOKEN_SECRET, ...options.agentSession });
  builder = builder.overrideProvider(SESSION_REFRESH_RATE_LIMITER).useValue(options.sessionRefreshRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(agentAuthConfig.KEY).useValue(options.agentAuth ?? { providers: [] });
  if (options.externalTokenVerifier !== undefined) builder = builder.overrideProvider(EXTERNAL_TOKEN_VERIFIER).useValue(options.externalTokenVerifier);
  if (options.customerTokenVerifier !== undefined) builder = builder.overrideProvider(CUSTOMER_TOKEN_VERIFIER).useValue(options.customerTokenVerifier);
  builder = builder.overrideProvider(EXCHANGE_ADDRESS_RATE_LIMITER).useValue(options.exchangeAddressRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(EXCHANGE_IDENTITY_RATE_LIMITER).useValue(options.exchangeIdentityRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(tenancyConfig.KEY).useValue({ mode: TenancyMode.SINGLE, reservedSlugs: [], ...options.tenancy } satisfies TenancyConfig);
  if (options.requestTenant !== undefined) builder = builder.overrideProvider(REQUEST_TENANT).useFactory({ factory: options.requestTenant, inject: [TENANT_CONTEXT] });
  if (options.dispatcher !== undefined) builder = builder.overrideProvider(DISPATCHER_CONFIG).useValue({ ...DEFAULT_DISPATCHER_CONFIG, ...options.dispatcher });
  if (options.clock !== undefined) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  if (options.ids !== undefined) builder = builder.overrideProvider(ID_GENERATOR).useValue(options.ids);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  try {
    configureApp(app, options.trustedProxies === undefined ? {} : { trustedProxies: options.trustedProxies });
    await app.init();
  } catch (error) {
    // A failed boot (database down) must not leak the half-started app: its shutdown hooks release what opened.
    await app.close().catch(() => undefined);
    throw error;
  }
  return {
    app,
    dbName,
    get: <T>(token: symbol | Type<T>): T => {
      const provider = app.get<T>(token, { strict: false });
      return token === TENANT_CONTEXT ? provider : inTestTenant(provider, app.get<TenantContext>(TENANT_CONTEXT, { strict: false }));
    },
    async close() {
      let cleanup: Connection | undefined;
      try {
        await app.close();
      } finally {
        // Whatever happened to the app, drop the database and never leave this connection open.
        try {
          cleanup = await mongoose.createConnection(inject('mongoUri'), { dbName }).asPromise();
          await cleanup.dropDatabase();
        } finally {
          await cleanup?.close();
        }
      }
    },
  };
}
