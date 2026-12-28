import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from './env.js';
import { parseOriginEnv, PUBLIC_URL_VARIABLE } from './public-url.config.js';

/** ADR-0170 §8: the address an installation keeps for its customers, such as `https://academia.example.com`. */
export const CUSTOMER_PUBLIC_URL_VARIABLE = 'CUSTOMER_PUBLIC_URL';
/** The ones that say where the installation itself is. */
export const INSTALLATION_VARIABLES = [PUBLIC_URL_VARIABLE, 'API_PUBLIC_URL'] as const;

export interface CustomerPublicUrlConfig {
  /** Its origin. Absent: what is public answers in the address of the installation. */
  readonly url?: string;
}

/** The scheme, the name and the port if there is one, the rule of the chart and of the installer: nothing that `URL` forgives and a proxy reads as something else (`/`, `/.`, a comma, `https:/`). */
const ORIGIN_ALONE = /^[ \t\r\n]*https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?[ \t\r\n]*$/i;
export const isOriginAlone = (raw: string): boolean => ORIGIN_ALONE.test(raw);

/** The first of these variables with an address at that host, whatever its port or its path; one may hold a list (`parsePublicDomains`). What is not valid is left to its own parser. */
export const variableAtHost = <V extends string>(env: NodeJS.ProcessEnv, hostname: string, variables: readonly V[]): V | undefined =>
  variables.find((variable) => (env[variable] ?? '').split(/[\s,]+/).some((address) => URL.canParse(address) && new URL(address).hostname.replace(/\.$/, '') === hostname));

/**
 * Optional, and an origin like `PUBLIC_URL`, but written as one: the Compose kit gives this same text to its proxy, for which anything after the name is a path, the only one it would serve. It
 * is another host than that of the installation, because nothing but the public pages answers there. Single mode only: hosted mode refuses it (`parseTenancyEnv`). A bad value fails the boot
 * naming the variable, and what is wrong when that is hard to see; never the value.
 */
export function parseCustomerPublicUrlEnv(env: NodeJS.ProcessEnv): CustomerPublicUrlConfig {
  const url = parseOriginEnv(env, CUSTOMER_PUBLIC_URL_VARIABLE);
  if (url === undefined) return {};
  const refusal = (why: string): InvalidEnvironmentError => new InvalidEnvironmentError([CUSTOMER_PUBLIC_URL_VARIABLE], why);
  if (!isOriginAlone(env[CUSTOMER_PUBLIC_URL_VARIABLE] ?? '')) throw refusal('it must be the origin alone, with no slash at the end');
  const taken = variableAtHost(env, new URL(url).hostname, INSTALLATION_VARIABLES);
  if (taken !== undefined) throw refusal(`the same host as ${taken}`);
  return { url };
}

/** Typed `customerPublicUrl` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const customerPublicUrlConfig = registerAs('customerPublicUrl', (): CustomerPublicUrlConfig => parseCustomerPublicUrlEnv(process.env));
