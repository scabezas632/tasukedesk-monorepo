import { describe, expect, it } from 'vitest';
import { academyDomainsOf, parseAcademyPublicUrlsEnv } from '../academy-public-urls.config.js';
import type { InvalidEnvironmentError } from '../env.js';

const [IBUILDER, ONSITE] = ['https://academy.ibuilder.example', 'https://academy.onsite.example'];

/** ADR-0176 §2: the domains an installation has for the portals of the academy (`ACADEMY_PUBLIC_URLS`). Written as those of the status pages, whose spec holds the rules of the list. */
describe('ACADEMY_PUBLIC_URLS (ADR-0176 §2)', () => {
  const why = (urls: string, env: NodeJS.ProcessEnv = {}): string => {
    try {
      parseAcademyPublicUrlsEnv({ ACADEMY_PUBLIC_URLS: urls, ...env });
    } catch (error) {
      expect((error as InvalidEnvironmentError).variables).toEqual(['ACADEMY_PUBLIC_URLS']);
      return (error as Error).message.replace('Invalid environment configuration: ACADEMY_PUBLIC_URLS', '');
    }
    throw new Error('It was taken');
  };

  it('has none when the variable is not set, and reads them in their order, each with its name', () => {
    expect(parseAcademyPublicUrlsEnv({})).toEqual({ domains: [] });
    expect(parseAcademyPublicUrlsEnv({ ACADEMY_PUBLIC_URLS: `${IBUILDER}, ${ONSITE}:8443` }).domains).toEqual([
      { name: 'academy.ibuilder.example', url: IBUILDER },
      { name: 'academy.onsite.example', url: `${ONSITE}:8443` },
    ]);
  });

  it('fails the boot when one is not an origin alone, or has no space after the comma', () => {
    expect(why(`${IBUILDER}, ${ONSITE}/curso`)).toBe(' (entry 2: it must be an https origin alone, with no slash at the end)');
    expect(why(`${IBUILDER},${ONSITE}`)).toBe(' (put a space after each comma)');
  });

  it.each([
    ['PUBLIC_URL', { PUBLIC_URL: ONSITE }],
    ['API_PUBLIC_URL', { API_PUBLIC_URL: `${ONSITE}/api` }],
    ['CUSTOMER_PUBLIC_URL', { CUSTOMER_PUBLIC_URL: ONSITE }],
    ['STATUS_PUBLIC_URLS', { STATUS_PUBLIC_URLS: `https://status.example.com, ${ONSITE}:8443` }],
    ['entry 1', {}],
  ])('fails the boot when one has the host of %s, whatever the port', (taken, env) => {
    expect(why(`${taken === 'entry 1' ? `${ONSITE}:8443` : IBUILDER}, ${ONSITE}`, env)).toBe(` (entry 2: the same host as ${taken})`);
  });

  it('offers a portal the address for the customers too, first, which is why nobody writes it twice', () => {
    const { domains } = parseAcademyPublicUrlsEnv({ ACADEMY_PUBLIC_URLS: ONSITE });
    expect(academyDomainsOf({ url: IBUILDER }, { domains })).toEqual([{ name: 'academy.ibuilder.example', url: IBUILDER }, ...domains]);
    expect(academyDomainsOf({}, { domains })).toEqual(domains);
  });
});
