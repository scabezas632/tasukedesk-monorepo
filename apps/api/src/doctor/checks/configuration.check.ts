import { InvalidEnvironmentError, parseEnv } from '../../config/env.js';
import { parseGmailEnv } from '../../email/infrastructure/gmail.config.js';
import type { GmailOAuthSettings } from '../../email/infrastructure/gmail.config.js';
import { parseCustomerPublicUrlEnv } from '../../config/customer-public-url.config.js';
import { parsePublicUrlEnv } from '../../config/public-url.config.js';
import { parseAcademyPublicUrlsEnv } from '../../config/academy-public-urls.config.js';
import { parseStatusPublicUrlsEnv } from '../../config/status-public-urls.config.js';
import { parseLinearEnv } from '../../linear/infrastructure/linear.config.js';
import { parseTrustedProxiesEnv } from '../../config/trusted-proxies.config.js';
import { parseAgentAuthEnv } from '../../identity/infrastructure/config/agent-auth.config.js';
import type { AgentIdentityProviderConfig } from '../../identity/infrastructure/config/agent-auth.config.js';
import { parseAgentSessionEnv } from '../../identity/infrastructure/config/agent-session.config.js';
import { parseApiPublicUrlEnv } from '../../identity/infrastructure/config/api-public-url.config.js';
import { parseBootstrapAdminEnv } from '../../identity/infrastructure/config/bootstrap-admin.config.js';
import { parseExchangeRateLimitEnv } from '../../identity/infrastructure/config/exchange-rate-limit.config.js';
import { parseSignInOptionsRateLimitEnv } from '../../identity/infrastructure/config/sign-in-options-rate-limit.config.js';
import { parseArticleVideoStoreEnv } from '../../knowledge/infrastructure/article-videos/article-video-store.config.js';
import type { ArticleVideoStoreConfig } from '../../knowledge/infrastructure/article-videos/article-video-store.config.js';
import { captionGeneratorLabel, parseCaptionGeneratorEnv } from '../../knowledge/infrastructure/caption-generator/caption-generator.config.js';
import type { CaptionGeneratorConfig } from '../../knowledge/infrastructure/caption-generator/caption-generator.config.js';
import { antivirusLabel } from '../../ticketing/infrastructure/attachments/antivirus.probe.js';
import { parseMalwareScannerEnv } from '../../ticketing/infrastructure/attachments/malware-scanner.config.js';
import type { MalwareScannerConfig } from '../../ticketing/infrastructure/attachments/malware-scanner.config.js';
import { readProblemTypeBaseUri } from '../../shared/infrastructure/http/problem-type-base-uri.js';
import { parseMetricsEnv } from '../../shared/infrastructure/metrics/metrics.config.js';
import { parseMigrationsEnv } from '../../shared/infrastructure/migrations/migrations.config.js';
import type { MigrationsConfig } from '../../shared/infrastructure/migrations/migrations.config.js';
import { parseSchedulerEnv } from '../../shared/infrastructure/scheduling/scheduler.config.js';
import { parseSecretSealingEnv } from '../../shared/infrastructure/secrets/secret-sealing.config.js';
import { parseTenancyEnv, TenancyMode } from '../../shared/infrastructure/tenancy/tenancy.config.js';
import { parseTenantLookupRateLimitEnv } from '../../tenancy/infrastructure/config/tenant-lookup-rate-limit.config.js';
import { attachmentStoreLabel } from '../../ticketing/infrastructure/attachments/attachment-store.factory.js';
import { parseAttachmentsEnv } from '../../ticketing/infrastructure/attachments/attachments.config.js';
import type { AttachmentsConfig } from '../../ticketing/infrastructure/attachments/attachments.config.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding, Facts } from '../doctor-finding.js';

/**
 * Every parser the API's boot runs on its environment (the `registerAs` namespaces, `TRUSTED_PROXIES` of main.ts and the Problem Details namespace), run here on the
 * same environment: what fails here fails the boot. Each one throws `InvalidEnvironmentError`, which names variables and positions only, never a value.
 */
const PARSERS = {
  mongo: parseEnv,
  tenancy: parseTenancyEnv,
  publicUrl: parsePublicUrlEnv,
  apiPublicUrl: parseApiPublicUrlEnv,
  customerPublicUrl: parseCustomerPublicUrlEnv,
  statusPublicUrls: parseStatusPublicUrlsEnv,
  academyPublicUrls: parseAcademyPublicUrlsEnv,
  problemTypeBaseUri: readProblemTypeBaseUri,
  trustedProxies: parseTrustedProxiesEnv,
  agentAuth: parseAgentAuthEnv,
  agentSession: parseAgentSessionEnv,
  bootstrapAdmin: parseBootstrapAdminEnv,
  secretSealing: parseSecretSealingEnv,
  attachments: parseAttachmentsEnv,
  articleVideos: parseArticleVideoStoreEnv,
  captionGenerator: parseCaptionGeneratorEnv,
  malwareScanner: parseMalwareScannerEnv,
  migrations: parseMigrationsEnv,
  scheduler: parseSchedulerEnv,
  exchangeRateLimit: parseExchangeRateLimitEnv,
  signInOptionsRateLimit: parseSignInOptionsRateLimitEnv,
  tenantLookupRateLimit: parseTenantLookupRateLimitEnv,
  gmail: parseGmailEnv,
  linear: parseLinearEnv,
  metrics: parseMetricsEnv,
} as const satisfies Record<string, (env: NodeJS.ProcessEnv) => unknown>;

type Part = keyof typeof PARSERS;
type Parsed = { -readonly [P in Part]?: ReturnType<(typeof PARSERS)[P]> };

/** The variable to name when a parser fails with something other than `InvalidEnvironmentError` (Zod's own error, never echoed). */
const FALLBACK_VARIABLE: Partial<Record<Part, string>> = { problemTypeBaseUri: 'PROBLEM_TYPE_BASE_URI', mongo: 'MONGODB_URI' };

/** What the other checks need from the configuration. A part whose parser failed is left out; the checks that need it are skipped. */
export interface DoctorConfig {
  readonly mongoUri?: string;
  readonly serverSelectionTimeoutMs?: number;
  readonly tenancyMode?: TenancyMode;
  /** `PUBLIC_URL`, its origin; `null` when it is not set (two-name mode), `undefined` when it is not valid. */
  readonly publicUrl?: string | null;
  /** `CUSTOMER_PUBLIC_URL` (ADR-0170 §8), its origin; `null` when it is not set, `undefined` when it is not valid. */
  readonly customerPublicUrl?: string | null;
  /** `STATUS_PUBLIC_URLS` (ADR-0173 §8), their origins; `undefined` when one is not valid. */
  readonly statusPublicUrls?: readonly string[];
  /** `ACADEMY_PUBLIC_URLS` (ADR-0176 §2), their origins; `undefined` when one is not valid. */
  readonly academyPublicUrls?: readonly string[];
  readonly providers?: readonly AgentIdentityProviderConfig[];
  readonly attachments?: AttachmentsConfig;
  /** ADR-0170 §1: where the videos of articles are kept; without a store there are none. */
  readonly articleVideos?: ArticleVideoStoreConfig;
  /** ADR-0179 §7: who writes their subtitles; without a service they are uploaded. */
  readonly captionGenerator?: CaptionGeneratorConfig;
  /** ADR-0193 §1: the antivirus of the attachments, or none. */
  readonly malwareScanner?: MalwareScannerConfig;
  readonly migrations?: MigrationsConfig;
  /** The master keys are configured (`SECRET_SEALING_KEYS`): what a mailbox's access is sealed with. */
  readonly sealing?: boolean;
  /** The Gmail OAuth client (ADR-0048); `undefined` when there is none or its variables are invalid. */
  readonly gmail?: GmailOAuthSettings;
  /** Where Google returns after a consent, client or not (ADR-0052 §5: what a client saved from the panel uses). */
  readonly gmailRedirectUri?: string;
}

/** `entry 2` from `Invalid environment configuration: X (entry 2)`: a position, never a value. */
const whereOf = (error: InvalidEnvironmentError): string | undefined => /\(([^()]*)\)$/.exec(error.message)?.[1];

function featuresOf(parsed: Required<Parsed>): Facts {
  const mode = parsed.tenancy.mode;
  return {
    tenancyMode: mode,
    ...(parsed.publicUrl === undefined ? {} : { publicUrl: parsed.publicUrl }),
    ...(parsed.customerPublicUrl.url !== undefined && { customerPublicUrl: parsed.customerPublicUrl.url }),
    ...(parsed.statusPublicUrls.domains.length > 0 && { statusPublicUrls: parsed.statusPublicUrls.domains.map(({ url }) => url) }),
    ...(parsed.academyPublicUrls.domains.length > 0 && { academyPublicUrls: parsed.academyPublicUrls.domains.map(({ url }) => url) }),
    signInProviders: parsed.agentAuth.providers.map((provider) => `${provider.name} (${provider.kind ?? 'BRIDGE'})`),
    ...(mode === TenancyMode.SINGLE && { firstAdministrator: parsed.bootstrapAdmin === undefined ? 'setup code' : 'BOOTSTRAP_ADMIN_*' }),
    attachmentStore: attachmentStoreLabel(parsed.attachments),
    ...(parsed.attachments.previous !== undefined && { previousAttachmentStore: attachmentStoreLabel(parsed.attachments.previous) }),
    ...(parsed.articleVideos.s3 !== undefined && { articleVideoStore: attachmentStoreLabel({ store: 's3', s3: parsed.articleVideos.s3 }) }),
    ...(parsed.captionGenerator.transcribe !== undefined && { captionGenerator: captionGeneratorLabel(parsed.captionGenerator.transcribe) }),
    ...(parsed.malwareScanner.scanner === 'clamav' && { antivirus: antivirusLabel(parsed.malwareScanner) }),
    secretSealing: parsed.secretSealing.keyring !== undefined,
    scheduler: parsed.scheduler.enabled,
    migrationsAutoRun: parsed.migrations.autoRun,
    trustedProxies: parsed.trustedProxies.length,
    gmailClient: parsed.gmail.oauth !== undefined,
    linearClient: parsed.linear.oauth !== undefined,
    linearWebhooks: parsed.linear.webhookSecret !== undefined,
    metrics: parsed.metrics.enabled,
  };
}

/** The boot's validation of the environment, and which optional features it turns on. */
export function checkConfiguration(env: NodeJS.ProcessEnv): { readonly findings: DoctorFinding[]; readonly config: DoctorConfig } {
  const parsed: Parsed = {};
  const variables = new Set<string>();
  const where = new Set<string>();
  for (const part of Object.keys(PARSERS) as Part[]) {
    try {
      (parsed as Record<Part, unknown>)[part] = PARSERS[part](env);
    } catch (error) {
      if (!(error instanceof InvalidEnvironmentError)) {
        variables.add(FALLBACK_VARIABLE[part] ?? part);
        continue;
      }
      for (const variable of error.variables) variables.add(variable);
      const position = whereOf(error);
      if (position !== undefined) where.add(`${error.variables.join(', ')}: ${position}`);
    }
  }
  const config: DoctorConfig = {
    ...(parsed.mongo !== undefined && { mongoUri: parsed.mongo.MONGODB_URI, serverSelectionTimeoutMs: parsed.mongo.MONGODB_SERVER_SELECTION_TIMEOUT_MS }),
    ...(parsed.tenancy !== undefined && { tenancyMode: parsed.tenancy.mode }),
    ...('publicUrl' in parsed && { publicUrl: parsed.publicUrl ?? null }),
    ...(parsed.customerPublicUrl !== undefined && { customerPublicUrl: parsed.customerPublicUrl.url ?? null }),
    ...(parsed.statusPublicUrls !== undefined && { statusPublicUrls: parsed.statusPublicUrls.domains.map(({ url }) => url) }),
    ...(parsed.academyPublicUrls !== undefined && { academyPublicUrls: parsed.academyPublicUrls.domains.map(({ url }) => url) }),
    ...(parsed.agentAuth !== undefined && { providers: parsed.agentAuth.providers }),
    ...(parsed.attachments !== undefined && { attachments: parsed.attachments }),
    ...(parsed.articleVideos !== undefined && { articleVideos: parsed.articleVideos }),
    ...(parsed.captionGenerator !== undefined && { captionGenerator: parsed.captionGenerator }),
    ...(parsed.malwareScanner !== undefined && { malwareScanner: parsed.malwareScanner }),
    ...(parsed.migrations !== undefined && { migrations: parsed.migrations }),
    ...(parsed.secretSealing !== undefined && { sealing: parsed.secretSealing.keyring !== undefined }),
    ...(parsed.gmail?.oauth !== undefined && { gmail: parsed.gmail.oauth }),
    ...(parsed.gmail?.redirectUri !== undefined && { gmailRedirectUri: parsed.gmail.redirectUri }),
  };
  if (variables.size > 0) {
    const facts: Facts = { variables: [...variables].sort(), ...(where.size > 0 && { where: [...where] }) };
    return { findings: [finding('configuration', DoctorStatus.FAIL, 'CONFIG_INVALID', facts)], config };
  }
  return { findings: [finding('configuration', DoctorStatus.OK, 'CONFIG_VALID', featuresOf(parsed as Required<Parsed>))], config };
}
