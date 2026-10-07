import { VersioningType } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

export interface ConfigureAppOptions {
  /**
   * The hops allowed to say who the end user is through `X-Forwarded-For` (`TRUSTED_PROXIES`, see `parseTrustedProxiesEnv`), in the form Express takes as `trust proxy`. Left out
   * or empty: no proxy is trusted and `request.ip` is the address of the socket. Trusting a hop also makes Express honor its `X-Forwarded-Proto` and `X-Forwarded-Host`.
   */
  readonly trustedProxies?: readonly string[];
}

/** Global HTTP setup shared by main.ts and the e2e tests (ADR-0016: major version in the path). */
export function configureApp(app: INestApplication, options: ConfigureAppOptions = {}): void {
  app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
  const { trustedProxies = [] } = options;
  // The Nest adapter is Express (`platform-express`): `request.ip` is the end user only behind the hops listed here.
  if (trustedProxies.length > 0) (app as NestExpressApplication).set('trust proxy', [...trustedProxies]);
}
