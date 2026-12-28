import { isOriginAlone, variableAtHost } from './customer-public-url.config.js';
import { InvalidEnvironmentError } from './env.js';
import { originOf } from './public-url.config.js';

/** A name the installation keeps for one kind of page (the status pages, the portals of the academy), where nothing else answers. */
export interface PublicDomain {
  /** `status.example.com`: what the administrator chooses in the panel, and what is stored. */
  readonly name: string;
  /** Its origin. */
  readonly url: string;
}

/**
 * The domains in a variable: origins as that of the customers (`CUSTOMER_PUBLIC_URL`), separated by a comma and a space, or by a space alone, which is how the proxy of the Compose kit reads this
 * same text. Each one has a host of its own, which none of `others` uses. A bad value fails the boot naming the variable, the place of the entry and what is wrong; never the value.
 */
export function parsePublicDomains(env: NodeJS.ProcessEnv, variable: string, others: readonly string[]): readonly PublicDomain[] {
  const refusal = (why: string): InvalidEnvironmentError => new InvalidEnvironmentError([variable], why);
  const raw = env[variable]?.trim() ?? '';
  if (raw === '') return [];
  if (/,\S/.test(raw)) throw refusal('put a space after each comma');
  const entries = raw.split(/\s+/);
  const domains: PublicDomain[] = [];
  entries.forEach((entry, index) => {
    const refused = (why: string): InvalidEnvironmentError => refusal(`entry ${index + 1}: ${why}`);
    // A comma says that another one follows: after the last it is an error, also for that proxy.
    const text = index < entries.length - 1 ? entry.replace(/,$/, '') : entry;
    const url = isOriginAlone(text) ? originOf(text) : undefined;
    if (url === undefined) throw refused('it must be an https origin alone, with no slash at the end');
    const name = new URL(url).hostname;
    const before = domains.findIndex((domain) => domain.name === name);
    const taken = before === -1 ? variableAtHost(env, name, others) : `entry ${before + 1}`;
    if (taken !== undefined) throw refused(`the same host as ${taken}`);
    domains.push({ name, url });
  });
  return domains;
}
