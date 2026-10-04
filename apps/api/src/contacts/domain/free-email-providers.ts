import { normalizeDomain } from './company-domain.js';

/** Whether an e-mail domain belongs to a free provider, which says nothing about the company of whoever uses it. */
export interface FreeEmailProviders {
  has(domain: string): boolean;
}

/**
 * Free and consumer mailbox providers (docs/03: step 3 of the contact resolution excludes them). Exact domains, in the
 * normalized form: `mail.gmail.com` is not here and `gmail.com.evil.test` is not `gmail.com`. A company can never
 * register one of these as its own domain either. The list is data: extend it through `StaticFreeEmailProviders`.
 */
export const DEFAULT_FREE_EMAIL_DOMAINS: readonly string[] = Object.freeze([
  'gmail.com', 'googlemail.com',
  'outlook.com', 'outlook.es', 'outlook.cl', 'hotmail.com', 'hotmail.es', 'hotmail.cl', 'hotmail.co.uk', 'live.com', 'live.cl', 'msn.com',
  'yahoo.com', 'yahoo.es', 'yahoo.cl', 'yahoo.com.ar', 'yahoo.com.mx', 'ymail.com', 'rocketmail.com',
  'icloud.com', 'me.com', 'mac.com',
  'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'tutanota.com', 'tuta.io', 'fastmail.com', 'hey.com', 'zoho.com',
  'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 't-online.de', 'mail.com',
  'yandex.com', 'yandex.ru', 'mail.ru',
  'qq.com', '163.com', '126.com', 'naver.com',
  'orange.fr', 'wanadoo.fr', 'free.fr', 'libero.it',
  'terra.com.br', 'bol.com.br', 'terra.cl', 'vtr.net', 'entelchile.net', 'latinmail.com',
]);

export class StaticFreeEmailProviders implements FreeEmailProviders {
  private readonly domains: ReadonlySet<string>;

  /** `extra`: domains an installation also treats as free. One that is not a domain is a configuration error, never silently dropped. */
  constructor(extra: readonly string[] = []) {
    const added = extra.map((domain) => {
      const normalized = normalizeDomain(domain);
      if (normalized === undefined) throw new Error('An extra free e-mail provider is not a domain');
      return normalized;
    });
    this.domains = new Set([...DEFAULT_FREE_EMAIL_DOMAINS, ...added]);
  }

  has(domain: string): boolean {
    const normalized = normalizeDomain(domain);
    return normalized !== undefined && this.domains.has(normalized);
  }
}
