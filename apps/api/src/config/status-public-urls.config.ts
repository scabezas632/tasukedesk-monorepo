import { registerAs } from '@nestjs/config';
import { CUSTOMER_PUBLIC_URL_VARIABLE, INSTALLATION_VARIABLES, isOriginAlone, variableAtHost } from './customer-public-url.config.js';
import { InvalidEnvironmentError } from './env.js';
import { originOf } from './public-url.config.js';

/** ADR-0173 §8: the domains an installation has for its status pages, such as `https://status.example.com, https://status.example.org`. */
export const STATUS_PUBLIC_URLS_VARIABLE = 'STATUS_PUBLIC_URLS';

export interface StatusDomain {
  /** `status.example.com`: what the administrator of the organization chooses, and what a page keeps. */
  readonly name: string;
  /** Its origin. */
  readonly url: string;
}
export interface StatusPublicUrlsConfig {
  /** In the order of the variable. Empty: the pages answer where the other public ones do. */
  readonly domains: readonly StatusDomain[];
}

const refusal = (why: string): InvalidEnvironmentError => new InvalidEnvironmentError([STATUS_PUBLIC_URLS_VARIABLE], why);

/**
 * Optional: origins as that of the customers (`CUSTOMER_PUBLIC_URL`), separated by a comma and a space, or by a space alone, which is how the proxy of the Compose kit reads this same text. Each
 * one has a host of its own, because nothing but the status pages answers there. Single mode only: hosted mode refuses it (`parseTenancyEnv`). A bad value fails the boot naming the variable, the
 * place of the entry and what is wrong; never the value.
 */
export function parseStatusPublicUrlsEnv(env: NodeJS.ProcessEnv): StatusPublicUrlsConfig {
  const raw = env[STATUS_PUBLIC_URLS_VARIABLE]?.trim() ?? '';
  if (raw === '') return { domains: [] };
  if (/,\S/.test(raw)) throw refusal('put a space after each comma');
  const entries = raw.split(/\s+/);
  const domains: StatusDomain[] = [];
  entries.forEach((entry, index) => {
    const refused = (why: string): InvalidEnvironmentError => refusal(`entry ${index + 1}: ${why}`);
    // A comma says that another one follows: after the last it is an error, also for that proxy.
    const text = index < entries.length - 1 ? entry.replace(/,$/, '') : entry;
    const url = isOriginAlone(text) ? originOf(text) : undefined;
    if (url === undefined) throw refused('it must be an https origin alone, with no slash at the end');
    const name = new URL(url).hostname;
    const before = domains.findIndex((domain) => domain.name === name);
    const taken = before === -1 ? variableAtHost(env, name, [...INSTALLATION_VARIABLES, CUSTOMER_PUBLIC_URL_VARIABLE]) : `entry ${before + 1}`;
    if (taken !== undefined) throw refused(`the same host as ${taken}`);
    domains.push({ name, url });
  });
  return { domains };
}

/** Typed `statusPublicUrls` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const statusPublicUrlsConfig = registerAs('statusPublicUrls', (): StatusPublicUrlsConfig => parseStatusPublicUrlsEnv(process.env));
