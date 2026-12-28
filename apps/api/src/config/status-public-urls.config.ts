import { registerAs } from '@nestjs/config';
import { CUSTOMER_PUBLIC_URL_VARIABLE, INSTALLATION_VARIABLES } from './customer-public-url.config.js';
import { parsePublicDomains } from './public-domains.js';
import type { PublicDomain } from './public-domains.js';

/** ADR-0173 §8: the domains an installation has for its status pages, such as `https://status.example.com, https://status.example.org`. */
export const STATUS_PUBLIC_URLS_VARIABLE = 'STATUS_PUBLIC_URLS';

export type StatusDomain = PublicDomain;
export interface StatusPublicUrlsConfig {
  /** In the order of the variable. Empty: the pages answer where the other public ones do. */
  readonly domains: readonly StatusDomain[];
}

/** Optional (`parsePublicDomains`). Single mode only: hosted mode refuses it (`parseTenancyEnv`). */
export const parseStatusPublicUrlsEnv = (env: NodeJS.ProcessEnv): StatusPublicUrlsConfig => ({
  domains: parsePublicDomains(env, STATUS_PUBLIC_URLS_VARIABLE, [...INSTALLATION_VARIABLES, CUSTOMER_PUBLIC_URL_VARIABLE]),
});

/** Typed `statusPublicUrls` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const statusPublicUrlsConfig = registerAs('statusPublicUrls', (): StatusPublicUrlsConfig => parseStatusPublicUrlsEnv(process.env));
