import { registerAs } from '@nestjs/config';
import { CUSTOMER_PUBLIC_URL_VARIABLE, INSTALLATION_VARIABLES } from './customer-public-url.config.js';
import type { CustomerPublicUrlConfig } from './customer-public-url.config.js';
import { parsePublicDomains } from './public-domains.js';
import type { PublicDomain } from './public-domains.js';
import { STATUS_PUBLIC_URLS_VARIABLE } from './status-public-urls.config.js';

/** ADR-0176 §2: the domains an installation has for the portals of the academy, such as `https://academy.example.com, https://academy.example.org`. */
export const ACADEMY_PUBLIC_URLS_VARIABLE = 'ACADEMY_PUBLIC_URLS';

export interface AcademyPublicUrlsConfig {
  /** In the order of the variable, without the address for the customers (`academyDomainsOf`). */
  readonly domains: readonly PublicDomain[];
}

/** Optional (`parsePublicDomains`). Single mode only: hosted mode refuses it (`parseTenancyEnv`). */
export const parseAcademyPublicUrlsEnv = (env: NodeJS.ProcessEnv): AcademyPublicUrlsConfig => ({
  domains: parsePublicDomains(env, ACADEMY_PUBLIC_URLS_VARIABLE, [...INSTALLATION_VARIABLES, CUSTOMER_PUBLIC_URL_VARIABLE, STATUS_PUBLIC_URLS_VARIABLE]),
});

/**
 * The domains a portal may take: the address for the customers, which one of them may share with the public pages, and those of the variable. That address is refused in the variable, because the
 * proxy of the Compose kit does not start with the same site twice.
 */
export const academyDomainsOf = ({ url }: CustomerPublicUrlConfig, { domains }: AcademyPublicUrlsConfig): readonly PublicDomain[] =>
  url === undefined ? domains : [{ name: new URL(url).hostname, url }, ...domains];

/** Typed `academyPublicUrls` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const academyPublicUrlsConfig = registerAs('academyPublicUrls', (): AcademyPublicUrlsConfig => parseAcademyPublicUrlsEnv(process.env));
