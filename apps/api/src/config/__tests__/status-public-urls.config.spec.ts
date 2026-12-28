import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../env.js';
import { parseStatusPublicUrlsEnv } from '../status-public-urls.config.js';

const [IBUILDER, ONSITE] = ['https://status.ibuilder.example', 'https://status.onsite.example'];

/** ADR-0173 §8: the domains an installation has for its status pages (`STATUS_PUBLIC_URLS`). Optional; names of their own, where nothing else answers. */
describe('STATUS_PUBLIC_URLS (ADR-0173 §8)', () => {
  const refused = (urls: string, env: NodeJS.ProcessEnv = {}): InvalidEnvironmentError => {
    try {
      parseStatusPublicUrlsEnv({ STATUS_PUBLIC_URLS: urls, ...env });
    } catch (error) {
      return error as InvalidEnvironmentError;
    }
    throw new Error('It was taken');
  };
  const why = (urls: string, env?: NodeJS.ProcessEnv): string => refused(urls, env).message.replace('Invalid environment configuration: STATUS_PUBLIC_URLS', '');

  it('has none when the variable is not set or blank', () => {
    expect([parseStatusPublicUrlsEnv({}), parseStatusPublicUrlsEnv({ STATUS_PUBLIC_URLS: '  ' })]).toEqual([{ domains: [] }, { domains: [] }]);
  });

  it.each([`${IBUILDER}, ${ONSITE}`, `${IBUILDER} ${ONSITE}`, ` ${IBUILDER},\n${ONSITE} `, `HTTPS://Status.iBuilder.example, ${ONSITE}`])('reads %j in its order, each with its name', (urls) => {
    expect(parseStatusPublicUrlsEnv({ STATUS_PUBLIC_URLS: urls }).domains).toEqual([
      { name: 'status.ibuilder.example', url: IBUILDER },
      { name: 'status.onsite.example', url: ONSITE },
    ]);
  });

  it('keeps the port in the address and out of the name, and takes one of this machine in plain http', () => {
    expect(parseStatusPublicUrlsEnv({ STATUS_PUBLIC_URLS: `${IBUILDER}:8443 http://127.0.0.1:3000` }).domains).toEqual([
      { name: 'status.ibuilder.example', url: `${IBUILDER}:8443` },
      { name: '127.0.0.1', url: 'http://127.0.0.1:3000' },
    ]);
  });

  it.each(['status.onsite.example', 'http://status.onsite.example', `${ONSITE}/`, `${ONSITE}/estado`, `${ONSITE}.`, `https://ana@status.onsite.example`, `${ONSITE},`, ',', `, ${ONSITE}`])(
    'fails the boot when the second is %j, naming the variable and its place, never the value',
    (second) => {
      const error = refused(`${IBUILDER}, ${second}`);
      expect([error.name, error.variables, why(`${IBUILDER}, ${second}`)]).toEqual(['InvalidEnvironmentError', ['STATUS_PUBLIC_URLS'], ' (entry 2: it must be an https origin alone, with no slash at the end)']);
      expect(error.message).not.toContain('example');
    },
  );

  it('asks for a space after each comma, because the proxy of the Compose kit gets the same text and does not start without it', () => {
    expect(why(`${IBUILDER},${ONSITE}`)).toBe(' (put a space after each comma)');
  });

  it.each([
    ['PUBLIC_URL', { PUBLIC_URL: 'https://STATUS.onsite.example:443/' }],
    ['API_PUBLIC_URL', { API_PUBLIC_URL: `${ONSITE}/api` }],
    ['CUSTOMER_PUBLIC_URL', { CUSTOMER_PUBLIC_URL: `${ONSITE}:8443` }],
    ['entry 1', {}],
  ])('fails the boot when one has the host of %s, whatever the port: something else answers there', (taken, env) => {
    expect(why(`${taken === 'entry 1' ? `${ONSITE}:8443` : IBUILDER}, ${ONSITE}`, env)).toBe(` (entry 2: the same host as ${taken})`);
  });
});
