import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { academyPublicUrlsConfig } from './config/academy-public-urls.config.js';
import type { AcademyPublicUrlsConfig } from './config/academy-public-urls.config.js';
import { customerPublicUrlConfig } from './config/customer-public-url.config.js';
import type { CustomerPublicUrlConfig } from './config/customer-public-url.config.js';
import { statusPublicUrlsConfig } from './config/status-public-urls.config.js';
import type { StatusPublicUrlsConfig } from './config/status-public-urls.config.js';
import { parseTrustedProxiesEnv } from './config/trusted-proxies.config.js';
import { apiPublicUrlConfig } from './identity/infrastructure/config/api-public-url.config.js';
import type { ApiPublicUrlConfig } from './identity/infrastructure/config/api-public-url.config.js';
import { NOOP_METRICS } from './shared/application/metrics.js';
import type { Metrics } from './shared/application/metrics.js';
import { customerAddressMiddleware } from './shared/infrastructure/http/customer-address.middleware.js';
import { httpMetricsMiddleware } from './shared/infrastructure/http/http-metrics.middleware.js';
import { securityHeadersMiddleware } from './shared/infrastructure/http/security-headers.middleware.js';
import { METRICS } from './shared/infrastructure/metrics/metrics.tokens.js';

export interface ConfigureAppOptions {
  /**
   * The hops allowed to say who the end user is through `X-Forwarded-For` (`TRUSTED_PROXIES`, see `parseTrustedProxiesEnv`), in the form Express takes as `trust proxy`. Left out
   * or empty: no proxy is trusted and `request.ip` is the address of the socket. Trusting a hop also makes Express honor its `X-Forwarded-Proto` and `X-Forwarded-Host`.
   */
  readonly trustedProxies?: readonly string[];
}

/** The options of the process environment (`TRUSTED_PROXIES`); a malformed value throws, so main.ts calls it before anything opens. */
export function appOptionsFromEnv(env: NodeJS.ProcessEnv): ConfigureAppOptions {
  return { trustedProxies: parseTrustedProxiesEnv(env) };
}

/** Global HTTP setup shared by main.ts and the e2e tests (ADR-0016: major version in the path). The Nest adapter is Express (`platform-express`). */
export function configureApp(app: NestExpressApplication, options: ConfigureAppOptions = {}): void {
  app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
  const { trustedProxies = [] } = options;
  // `request.ip` is the end user only behind the hops listed here.
  if (trustedProxies.length > 0) app.set('trust proxy', [...trustedProxies]);
  // An answer never names the framework (`X-Powered-By: Express`).
  app.disable('x-powered-by');
  // Before the routes, so every answer carries them, the ones no route matches included.
  app.use(securityHeadersMiddleware());
  // Before the routes, so every request is timed, the ones no route matches included (SP-14; a no-op while the metrics are off).
  // An app built without the MetricsModule (a test of a few controllers) records nothing.
  app.use(httpMetricsMiddleware(providedBy<Metrics>(app, METRICS, NOOP_METRICS)));
  // Before the routes, because it decides which of them answer at the address for the customers (ADR-0170 §8) and at the domains of the status pages (ADR-0173 §8) and of the academy portals (ADR-0176 §2).
  const { url: customers } = providedBy<CustomerPublicUrlConfig>(app, customerPublicUrlConfig.KEY, {});
  const { domains } = providedBy<StatusPublicUrlsConfig>(app, statusPublicUrlsConfig.KEY, { domains: [] });
  const { domains: academy } = providedBy<AcademyPublicUrlsConfig>(app, academyPublicUrlsConfig.KEY, { domains: [] });
  app.use(customerAddressMiddleware({ customers, api: providedBy<ApiPublicUrlConfig>(app, apiPublicUrlConfig.KEY, {}).publicUrl, status: domains.map(({ name }) => name), academy: academy.map(({ name }) => name) }));
}

/** What the app provides for the token, or `otherwise` in one built without its module. */
function providedBy<T>(app: NestExpressApplication, token: string | symbol, otherwise: T): T {
  try {
    return app.get<T>(token, { strict: false });
  } catch {
    return otherwise;
  }
}
