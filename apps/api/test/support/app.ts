import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { DynamicModule, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { MONITORING_SIGNAL_RATE_LIMITER } from '../../src/bulletins/bulletins.tokens.js';
import { useMonitoringRawBody } from '../../src/bulletins/infrastructure/http/monitoring-signal-body.js';
import type { CustomerTokenVerifier } from '../../src/contacts/application/ports/customer-token.verifier.js';
import { CUSTOMER_TOKEN_VERIFIER } from '../../src/contacts/contacts.tokens.js';
import type { OpenEscalationsReader } from '../../src/ticketing/application/ports/open-escalations.reader.js';
import { MALWARE_SCANNER, OPEN_ESCALATIONS_READER } from '../../src/ticketing/ticketing.tokens.js';
import type { MalwareScanner } from '../../src/ticketing/application/ports/malware.scanner.js';
import { useMcpRawBodies } from '../../src/mcp/infrastructure/http/mcp-raw-body.js';
import { useLinearRawBodies } from '../../src/linear/infrastructure/webhooks/linear-webhook-raw-body.js';
import { MCP_OAUTH_ADDRESS_RATE_LIMITER, MCP_OAUTH_GATE_RATE_LIMITER, MCP_OAUTH_METADATA_RATE_LIMITER, MCP_SLACK_RATE_LIMITER } from '../../src/mcp/mcp.tokens.js';
import { mcpAuthorizationConfig } from '../../src/mcp/infrastructure/mcp-authorization.config.js';
import type { McpAuthorizationConfig } from '../../src/mcp/infrastructure/mcp-authorization.config.js';
import { configureApp } from '../../src/configure-app.js';
import { mongoConfig } from '../../src/config/mongo.config.js';
import type { BootstrapAdminConfig } from '../../src/identity/infrastructure/bootstrap-admin.seeder.js';
import type { ExternalTokenVerifier } from '../../src/identity/application/ports/agent-tokens.js';
import { EXCHANGE_IDENTITY_RATE_LIMITER, EXCHANGE_ADDRESS_RATE_LIMITER, EXTERNAL_TOKEN_VERIFIER, INVITATION_RATE_LIMITER, OIDC_FETCH, OIDC_INSTALLATION_FETCH, PROVIDER_PICTURE_FETCHER, SESSION_REFRESH_RATE_LIMITER, SETUP_CODE_CONFIG, SETUP_CODE_RATE_LIMITER, SETUP_CODE_SECRETS, SIGN_IN_OPTIONS_RATE_LIMITER } from '../../src/identity/identity.tokens.js';
import type { ProviderPictureFetcher } from '../../src/identity/application/ports/agent-avatars.js';
import type { SetupCodeSecrets } from '../../src/identity/application/ports/setup-codes.js';
import type { GuardedFetch } from '../../src/shared/infrastructure/jose/guarded-jwks-fetch.js';
import { secretSealingConfig } from '../../src/shared/infrastructure/secrets/secret-sealing.config.js';
import { ZENDESK_FETCH } from '../../src/ticketing/ticketing.tokens.js';
import { customerPublicUrlConfig } from '../../src/config/customer-public-url.config.js';
import { academyPublicUrlsConfig } from '../../src/config/academy-public-urls.config.js';
import type { AcademyPublicUrlsConfig } from '../../src/config/academy-public-urls.config.js';
import { statusPublicUrlsConfig } from '../../src/config/status-public-urls.config.js';
import type { StatusPublicUrlsConfig } from '../../src/config/status-public-urls.config.js';
import { apiPublicUrlConfig } from '../../src/identity/infrastructure/config/api-public-url.config.js';
import type { SecretSealingConfig } from '../../src/shared/infrastructure/secrets/secret-sealing.config.js';
import { agentAuthConfig } from '../../src/identity/infrastructure/config/agent-auth.config.js';
import { agentSessionConfig, DEFAULT_AGENT_SESSION_CONFIG } from '../../src/identity/infrastructure/config/agent-session.config.js';
import type { AgentSessionConfig } from '../../src/identity/infrastructure/config/agent-session.config.js';
import type { AgentAuthConfig } from '../../src/identity/infrastructure/config/agent-auth.config.js';
import { bootstrapAdminConfig } from '../../src/identity/infrastructure/config/bootstrap-admin.config.js';
import { UnlimitedRateLimiter } from '../fakes/fake-rate-limiter.js';
import { uriForDatabase } from './mongo-uri.js';
import { directoryDatabaseOf } from '../../src/shared/infrastructure/directory/directory-database.js';
import { PROBLEM_TYPE_BASE_URI } from '../../src/shared/infrastructure/http/problem-type-base-uri.js';
import { DEFAULT_DISPATCHER_CONFIG } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import type { DispatcherConfig } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { DISPATCHER_CONFIG } from '../../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { CaptionGenerator } from '../../src/knowledge/application/ports/caption-generator.js';
import { articleVideoStoreConfig } from '../../src/knowledge/infrastructure/article-videos/article-video-store.config.js';
import type { ArticleVideoStoreConfig } from '../../src/knowledge/infrastructure/article-videos/article-video-store.config.js';
import { CAPTION_GENERATOR } from '../../src/knowledge/knowledge.tokens.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import { attachmentsConfig, DEFAULT_ATTACHMENTS_CONFIG } from '../../src/ticketing/infrastructure/attachments/attachments.config.js';
import { customerUploadsConfig, DEFAULT_CUSTOMER_UPLOADS_CONFIG } from '../../src/ticketing/infrastructure/attachments/customer-uploads.config.js';
import type { CustomerUploadsConfig } from '../../src/ticketing/infrastructure/attachments/customer-uploads.config.js';
import type { AttachmentsConfig } from '../../src/ticketing/infrastructure/attachments/attachments.config.js';
import { DEFAULT_SCHEDULER_CONFIG, schedulerConfig } from '../../src/shared/infrastructure/scheduling/scheduler.config.js';
import type { SchedulerConfig } from '../../src/shared/infrastructure/scheduling/scheduler.config.js';
import { CLOCK, ID_GENERATOR } from '../../src/shared/shared.tokens.js';
import type { RateLimiter } from '../../src/shared/application/rate-limiter.js';
import type { Clock } from '../../src/shared/kernel/clock.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';
import type { RequestTenant } from '../../src/shared/infrastructure/tenancy/request-tenant.js';
import { tenancyConfig, TenancyMode } from '../../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../src/shared/infrastructure/tenancy/tenancy.config.js';
import { REQUEST_TENANT, TENANT_CONTEXT } from '../../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { inTestTenant } from './tenant.js';
import { TENANT_LOOKUP_RATE_LIMITER } from '../../src/tenancy/tenancy.tokens.js';
import { DEFAULT_TENANT_NAME } from '../../src/shared/kernel/default-tenant.js';
import type { Migration } from '../../src/shared/infrastructure/migrations/migration.js';
import { migrationsConfig } from '../../src/shared/infrastructure/migrations/migrations.config.js';
import type { MigrationsConfig } from '../../src/shared/infrastructure/migrations/migrations.config.js';
import { MIGRATION_LIST } from '../../src/shared/infrastructure/migrations/migrations.tokens.js';
import { DEFAULT_GMAIL_CONFIG, gmailConfig } from '../../src/email/infrastructure/gmail.config.js';
import type { GmailConfig } from '../../src/email/infrastructure/gmail.config.js';
import { DEFAULT_LINEAR_CONFIG, linearConfig } from '../../src/linear/infrastructure/linear.config.js';
import type { LinearConfig } from '../../src/linear/infrastructure/linear.config.js';
import { DEFAULT_SLACK_CONFIG, slackConfig } from '../../src/slack/infrastructure/slack.config.js';
import type { SlackConfig } from '../../src/slack/infrastructure/slack.config.js';
import type { InstallationDiagnosis } from '../../src/installation/application/ports/installation-diagnosis.js';
import { installationAddressesOf } from '../../src/installation/infrastructure/installation-addresses.js';
import { INSTALLATION_GMAIL_CLIENT } from '../../src/email/infrastructure/gmail/installation-gmail-client.js';
import type { InstallationGmailClient } from '../../src/email/infrastructure/gmail/installation-gmail-client.js';
import { metricsConfig } from '../../src/shared/infrastructure/metrics/metrics.config.js';
import type { MetricsConfig } from '../../src/shared/infrastructure/metrics/metrics.config.js';
import { INSTALLATION_ADDRESSES, INSTALLATION_DIAGNOSIS, INSTALLATION_RATE_LIMITER } from '../../src/installation/installation.tokens.js';
import { widgetBundleConfig } from '../../src/installation/infrastructure/widget-bundle/widget-bundle.config.js';
import type { WidgetBundleConfig } from '../../src/installation/infrastructure/widget-bundle/widget-bundle.config.js';

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly dbName: string;
  /**
   * Typed lookup of a provider of any module (strict: false). Every method called on it outside a tenant runs inside the test tenant (ADR-0030): a
   * test that calls a use case or a store directly does what a guard does for a request. Inside a tenant the test entered, it stays in that one.
   * `app.get` gives the bare provider.
   */
  get<T>(token: symbol | Type<T>): T;
  /** Closes the app and drops the database of this test file and its directory database. */
  close(): Promise<void>;
}

/** The server secret of the session tokens in tests: fixed, so a token derived in one test app is the same in another. */
/** A directory that never exists: the test app's widget bundle unless a test gives one. */
const NO_WIDGET_BUNDLE: WidgetBundleConfig = { directory: fileURLToPath(new URL('./no-widget-bundle/', import.meta.url)) };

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
  /** F67: the per-address limit of `GET /v1/auth/sign-in-options`. Left out: nobody is limited. */
  readonly signInOptionsRateLimiter?: RateLimiter;
  /** S9: the per-address limit of `GET /v1/tenants/by-slug/{slug}`. Left out: nobody is limited. */
  readonly tenantLookupRateLimiter?: RateLimiter;
  /** The per-verified-identity budget of `POST /v1/auth/exchange`. Left out: nobody is limited. */
  readonly exchangeIdentityRateLimiter?: RateLimiter;
  /** The life and the refresh budget of the panel sessions (ADR-0040). Left out: the defaults, with nobody limited. */
  readonly agentSession?: Partial<AgentSessionConfig>;
  /** The refresh budget of one session. Left out: nobody is limited. */
  readonly sessionRefreshRateLimiter?: RateLimiter;
  /** ADR-0069 §8: the per-address limit of the sign-in starts that bring an agent invitation. Left out: nobody is limited. */
  readonly invitationRateLimiter?: RateLimiter;
  /** The hops whose `X-Forwarded-For` is believed (`TRUSTED_PROXIES`). Left out: none, whatever the process environment holds. */
  readonly trustedProxies?: readonly string[];
  /** Replaces the verifier of customer tokens (tests verify against local keys: no network). */
  readonly customerTokenVerifier?: CustomerTokenVerifier;
  /** Replaces the Phase 1 reader of open escalations (none exist before Phase 3): a test plays the escalations context (ADR-0053). */
  readonly openEscalations?: OpenEscalationsReader;
  /**
   * Overrides parts of the in-process dispatcher's configuration. A test about WHICH event wakes the loop slows the
   * idle poll down (`idleMs`) instead of racing it with a timeout that a loaded machine can exceed.
   */
  readonly dispatcher?: Partial<DispatcherConfig>;
  /** The scheduler (`SCHEDULER_*`). Left out: the defaults (on, polling every 2 s), whatever the process environment holds. */
  readonly scheduler?: Partial<SchedulerConfig>;
  /** The attachment store and its limits (`ATTACHMENT_*`, ADR-0049). Left out: GridFS with the default limits, whatever the process environment holds. */
  readonly attachments?: AttachmentsConfig;
  /** Where the videos of the academy are kept (`ARTICLE_VIDEO_*`, ADR-0170 §1). Left out: nowhere, whatever the process environment holds. */
  readonly articleVideos?: ArticleVideoStoreConfig;
  /** Who writes the subtitles of the videos (`ARTICLE_CAPTIONS_GENERATOR`, ADR-0179 §7). Left out: nobody, whatever the process environment holds. */
  readonly captionGenerator?: CaptionGenerator;
  /** The brakes of the customers' uploads (`CUSTOMER_UPLOAD_*`, ADR-0111 §3). Left out: the defaults, whatever the process environment holds. */
  readonly customerUploads?: CustomerUploadsConfig;
  /** The antivirus (ADR-0049 §5). Left out: the installation's, which answers `NOT_SCANNED`. */
  readonly malwareScanner?: MalwareScanner;
  /** The tenancy configuration (`TENANCY_MODE`, `TENANT_RESERVED_SLUGS`). Left out: single mode with no extra reserved subdomains, whatever the process environment holds. */
  readonly tenancy?: Partial<TenancyConfig>;
  /** Replaces the `RequestTenant` of the configured mode (ADR-0030), built over the app's own `TenantContext`: a test proves WHICH tenant a route stamps, or what a failed stamp answers. */
  readonly requestTenant?: (tenants: TenantContext) => RequestTenant;
  /** The master keys that seal secrets (`SECRET_SEALING_KEYS`). Left out: none, whatever the process environment holds (OIDC providers are refused). */
  readonly secretSealing?: SecretSealingConfig;
  /** Replaces the `fetch` of the organization's Zendesk connection (ADR-0079 §2): tests answer Zendesk locally, no network. Left out: the platform's. */
  readonly zendeskFetch?: typeof fetch;
  /** Replaces the download of a provider's picture (ADR-0102 §2.7): tests answer it locally, no network. Left out: the guarded fetcher. */
  readonly providerPictureFetcher?: ProviderPictureFetcher;
  /** Replaces the guarded fetch of what an organization's OIDC provider serves (discovery, token endpoint, key set): tests answer it locally, no network. */
  readonly oidcFetch?: GuardedFetch;
  /** The API's own public URL (`API_PUBLIC_URL`, F65). Left out: none, whatever the process environment holds. */
  readonly apiPublicUrl?: string;
  /** The address the installation keeps for its customers (`CUSTOMER_PUBLIC_URL`, ADR-0170 §8). Left out: none, whatever the process environment holds. */
  readonly customerPublicUrl?: string;
  /** The domains the installation has for its status pages (`STATUS_PUBLIC_URLS`, ADR-0173 §8), each as its origin. Left out: none, whatever the process environment holds. */
  readonly statusPublicUrls?: readonly string[];
  /** The domains it has for the portals of the academy (`ACADEMY_PUBLIC_URLS`, ADR-0176 §2), each as its origin. Left out: none, whatever the process environment holds. */
  readonly academyPublicUrls?: readonly string[];
  /**
   * ADR-0052 §4: the setup code of an installation without an administrator. Left out: the boot offers none (every other test app has no administrator and would keep a
   * code nobody asked for) and the starts with a code are not limited. Given: the boot offers one, with these secrets (scripted codes) and this per-address limiter.
   */
  readonly setupCode?: { readonly secrets?: SetupCodeSecrets; readonly rateLimiter?: RateLimiter };
  /** The database of this app (an existing one, for a test that prepares it before the boot). Left out: a new one. */
  readonly dbName?: string;
  /**
   * The data migrations of the boot: `list` replaces the build's registry, `config` the settings. Left out: the build's migrations run at boot, no downgrade
   * allowed, no version recorded, whatever the process environment holds.
   */
  readonly migrations?: { readonly list?: readonly Migration[]; readonly config?: Partial<MigrationsConfig> };
  /** The e-mail channel (`GMAIL_*`, ADR-0048): the OAuth client and Google's endpoints (a fake of them). Left out: no OAuth client, whatever the process environment holds. */
  readonly gmail?: Partial<GmailConfig>;
  /** The Linear integration (`LINEAR_*`, ADR-0124): the OAuth app and Linear's endpoints (a fake of them). Left out: no OAuth app, whatever the process environment holds. */
  readonly linear?: Partial<LinearConfig>;
  /** The «Instalación» page (ADR-0052 §5): the diagnosis (default: none, never the real probes), `PUBLIC_URL` and the limit of its reads (default: none). */
  readonly installation?: { readonly diagnosis?: InstallationDiagnosis; readonly publicUrl?: string; readonly rateLimiter?: RateLimiter };
  /**
   * The widget bundle (ADR-0113: `WIDGET_BUNDLE_DIR`, `TASUKE_VERSION`). Left out: a directory that holds no bundle and no version, whatever the process
   * environment holds or the machine has built, so the routes answer 404.
   */
  readonly widgetBundle?: WidgetBundleConfig;
  /** The operational metrics (`METRICS_*`, SP-14). Left out: off, whatever the process environment holds. Port 0 lets the system choose a free one. */
  readonly metrics?: Partial<MetricsConfig>;
  /**
   * Slack (ADR-0054): the Web API (a fake of it) and the panel links. Left out: Slack's real URL, never called because no test app has tokens unless it saves them.
   * Socket Mode stays off unless a test turns it on: no test app competes for the connection by surprise.
   */
  readonly slack?: Partial<SlackConfig>;
  /** The per-agent limit of the Slackbot MCP gate (ADR-0103 §8). Left out: nobody is limited. */
  readonly mcpSlackRateLimiter?: RateLimiter;
  /** ADR-0103: the MCP authorization server's configuration (`PUBLIC_URL`, `MCP_CLAUDE_CLIENT_ID`). Left out: none, whatever the process environment holds. */
  readonly mcpAuthorization?: McpAuthorizationConfig;
  /** The per-address limiter of `/v1/oauth/authorize`. Left out: unlimited. */
  readonly mcpOAuthAddressRateLimiter?: RateLimiter;
  /** The per-address limiter of the authorization server's metadata. Left out: unlimited. */
  readonly mcpOAuthMetadataRateLimiter?: RateLimiter;
  /** The per-agent limiter of `POST /v1/mcp`. Left out: unlimited. */
  readonly mcpOAuthGateRateLimiter?: RateLimiter;
  /** The limiter of the signals of each monitoring connection (ADR-0173 §6). Left out: unlimited. */
  readonly monitoringSignalRateLimiter?: RateLimiter;
}

/** The URI of the shared replica set pointing at one database. */
export const uriFor = (dbName: string): string => uriForDatabase(inject('mongoUri'), dbName);

/**
 * The real AppModule over its own database of the in-memory replica set. Config is replaced through the
 * typed provider, so the test never touches the process environment.
 */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const dbName = options.dbName ?? `e2e_${randomUUID().replaceAll('-', '')}`;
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
  if (options.openEscalations !== undefined) builder = builder.overrideProvider(OPEN_ESCALATIONS_READER).useValue(options.openEscalations);
  if (options.malwareScanner !== undefined) builder = builder.overrideProvider(MALWARE_SCANNER).useValue(options.malwareScanner);
  builder = builder.overrideProvider(EXCHANGE_ADDRESS_RATE_LIMITER).useValue(options.exchangeAddressRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(EXCHANGE_IDENTITY_RATE_LIMITER).useValue(options.exchangeIdentityRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(SIGN_IN_OPTIONS_RATE_LIMITER).useValue(options.signInOptionsRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(SETUP_CODE_CONFIG).useValue({ offerAtBoot: options.setupCode !== undefined });
  builder = builder.overrideProvider(INVITATION_RATE_LIMITER).useValue(options.invitationRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(SETUP_CODE_RATE_LIMITER).useValue(options.setupCode?.rateLimiter ?? new UnlimitedRateLimiter());
  if (options.setupCode?.secrets !== undefined) builder = builder.overrideProvider(SETUP_CODE_SECRETS).useValue(options.setupCode.secrets);
  builder = builder.overrideProvider(TENANT_LOOKUP_RATE_LIMITER).useValue(options.tenantLookupRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(tenancyConfig.KEY).useValue({ mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: DEFAULT_TENANT_NAME, ...options.tenancy } satisfies TenancyConfig);
  builder = builder.overrideProvider(migrationsConfig.KEY).useValue({ autoRun: true, allowDowngrade: false, ...options.migrations?.config } satisfies MigrationsConfig);
  if (options.migrations?.list !== undefined) builder = builder.overrideProvider(MIGRATION_LIST).useValue(options.migrations.list);
  builder = builder.overrideProvider(secretSealingConfig.KEY).useValue(options.secretSealing ?? { keyring: undefined });
  if (options.zendeskFetch !== undefined) builder = builder.overrideProvider(ZENDESK_FETCH).useValue(options.zendeskFetch);
  if (options.providerPictureFetcher !== undefined) builder = builder.overrideProvider(PROVIDER_PICTURE_FETCHER).useValue(options.providerPictureFetcher);
  builder = builder.overrideProvider(apiPublicUrlConfig.KEY).useValue(options.apiPublicUrl === undefined ? {} : { publicUrl: options.apiPublicUrl });
  builder = builder.overrideProvider(customerPublicUrlConfig.KEY).useValue(options.customerPublicUrl === undefined ? {} : { url: options.customerPublicUrl });
  builder = builder.overrideProvider(statusPublicUrlsConfig.KEY).useValue({ domains: (options.statusPublicUrls ?? []).map((url) => ({ name: new URL(url).hostname, url })) } satisfies StatusPublicUrlsConfig);
  builder = builder.overrideProvider(academyPublicUrlsConfig.KEY).useValue({ domains: (options.academyPublicUrls ?? []).map((url) => ({ name: new URL(url).hostname, url })) } satisfies AcademyPublicUrlsConfig);
  // One fetch plays every OIDC provider of a test, the organization's and the installation's (F38).
  if (options.oidcFetch !== undefined) builder = builder.overrideProvider(OIDC_FETCH).useValue(options.oidcFetch).overrideProvider(OIDC_INSTALLATION_FETCH).useValue(options.oidcFetch);
  if (options.requestTenant !== undefined) builder = builder.overrideProvider(REQUEST_TENANT).useFactory({ factory: options.requestTenant, inject: [TENANT_CONTEXT] });
  if (options.dispatcher !== undefined) builder = builder.overrideProvider(DISPATCHER_CONFIG).useValue({ ...DEFAULT_DISPATCHER_CONFIG, ...options.dispatcher });
  builder = builder.overrideProvider(schedulerConfig.KEY).useValue({ ...DEFAULT_SCHEDULER_CONFIG, ...options.scheduler } satisfies SchedulerConfig);
  builder = builder.overrideProvider(attachmentsConfig.KEY).useValue(options.attachments ?? DEFAULT_ATTACHMENTS_CONFIG);
  builder = builder.overrideProvider(articleVideoStoreConfig.KEY).useValue(options.articleVideos ?? {});
  builder = builder.overrideProvider(CAPTION_GENERATOR).useValue(options.captionGenerator === undefined ? None : Some(options.captionGenerator));
  builder = builder.overrideProvider(customerUploadsConfig.KEY).useValue(options.customerUploads ?? DEFAULT_CUSTOMER_UPLOADS_CONFIG);
  builder = builder.overrideProvider(gmailConfig.KEY).useValue({ ...DEFAULT_GMAIL_CONFIG, ...options.gmail } satisfies GmailConfig);
  builder = builder.overrideProvider(linearConfig.KEY).useValue({ ...DEFAULT_LINEAR_CONFIG, ...options.linear } satisfies LinearConfig);
  builder = builder.overrideProvider(slackConfig.KEY).useValue({ ...DEFAULT_SLACK_CONFIG, socketMode: false, ...options.slack } satisfies SlackConfig);
  builder = builder.overrideProvider(MCP_SLACK_RATE_LIMITER).useValue(options.mcpSlackRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(mcpAuthorizationConfig.KEY).useValue(options.mcpAuthorization ?? {});
  builder = builder.overrideProvider(MCP_OAUTH_ADDRESS_RATE_LIMITER).useValue(options.mcpOAuthAddressRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(MCP_OAUTH_METADATA_RATE_LIMITER).useValue(options.mcpOAuthMetadataRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(MCP_OAUTH_GATE_RATE_LIMITER).useValue(options.mcpOAuthGateRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(MONITORING_SIGNAL_RATE_LIMITER).useValue(options.monitoringSignalRateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(INSTALLATION_DIAGNOSIS).useValue(options.installation?.diagnosis ?? { run: () => Promise.resolve([]) });
  builder = builder.overrideProvider(INSTALLATION_RATE_LIMITER).useValue(options.installation?.rateLimiter ?? new UnlimitedRateLimiter());
  builder = builder.overrideProvider(INSTALLATION_ADDRESSES).useFactory({ factory: (client: InstallationGmailClient) => () => installationAddressesOf(options.installation?.publicUrl, client.current()), inject: [INSTALLATION_GMAIL_CLIENT] });
  builder = builder.overrideProvider(widgetBundleConfig.KEY).useValue(options.widgetBundle ?? NO_WIDGET_BUNDLE);
  builder = builder.overrideProvider(metricsConfig.KEY).useValue({ enabled: false, host: '127.0.0.1', port: 0, ...options.metrics } satisfies MetricsConfig);
  if (options.clock !== undefined) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  if (options.ids !== undefined) builder = builder.overrideProvider(ID_GENERATOR).useValue(options.ids);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  try {
    configureApp(app, options.trustedProxies === undefined ? {} : { trustedProxies: options.trustedProxies });
    useMcpRawBodies(app); // as main.ts does
    useLinearRawBodies(app);
    useMonitoringRawBody(app);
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
          await cleanup.useDb(directoryDatabaseOf(uriFor(dbName))).dropDatabase(); // the global directory of this app (ADR-0030 §3)
          await cleanup.dropDatabase();
        } finally {
          await cleanup?.close();
        }
      }
    },
  };
}
