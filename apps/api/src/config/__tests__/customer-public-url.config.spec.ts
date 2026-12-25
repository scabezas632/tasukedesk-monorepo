import { describe, expect, it } from 'vitest';
import { parseCustomerPublicUrlEnv } from '../customer-public-url.config.js';
import { InvalidEnvironmentError } from '../env.js';

/** ADR-0170 §8: the address an installation keeps for its customers (`CUSTOMER_PUBLIC_URL`), which serves only public pages. Optional; another one than that of the installation. */
describe('CUSTOMER_PUBLIC_URL (ADR-0170 §8)', () => {
  const refused = (env: NodeJS.ProcessEnv): InvalidEnvironmentError => {
    try {
      parseCustomerPublicUrlEnv(env);
    } catch (error) {
      return error as InvalidEnvironmentError;
    }
    throw new Error('It was taken');
  };

  it('is absent when the variable is not set or blank', () => {
    expect([parseCustomerPublicUrlEnv({}), parseCustomerPublicUrlEnv({ CUSTOMER_PUBLIC_URL: '  ', PUBLIC_URL: 'https://desk.example.com' })]).toEqual([{}, {}]);
  });

  it.each([
    ['https://academia.example.com', 'https://academia.example.com'],
    [' https://Academia.Example.com ', 'https://academia.example.com'],
    ['https://academia.example.com:8443', 'https://academia.example.com:8443'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
  ])('reads %s as its origin', (raw, url) => {
    expect(parseCustomerPublicUrlEnv({ CUSTOMER_PUBLIC_URL: raw, PUBLIC_URL: 'https://desk.example.com' })).toEqual({ url });
  });

  it.each([
    'academia.example.com', 'http://academia.example.com', 'https://academia.example.com/certificados', 'https://ana@academia.example.com', 'https://academia.example.com?a=1', 'https://academia.example.com/#a', 'ftp://academia.example.com',
    'https://academia.example.com/', 'https://academia.example.com/.', 'https://academia.example.com/%2e', 'https://academia.example.com,', 'https:/academia.example.com', 'https://@academia.example.com',
    'https://%61cademia.example.com', 'https://academia.example.com.', 'https://academia.example.com.:8443', 'https://academia.example.com\uFEFF',
  ])('fails the boot on %j, naming the variable and never the value', (raw) => {
    const error = refused({ CUSTOMER_PUBLIC_URL: raw });
    expect([error.name, error.variables]).toEqual(['InvalidEnvironmentError', ['CUSTOMER_PUBLIC_URL']]);
    expect(error.message).not.toContain('academia');
  });

  it('says why it takes no slash: the proxy of the Compose kit gets the same text, reads a path in it, and would answer an empty page to every link', () => {
    expect(refused({ CUSTOMER_PUBLIC_URL: ' https://academia.example.com/ ' }).message).toBe(
      'Invalid environment configuration: CUSTOMER_PUBLIC_URL (it must be the origin alone, with no slash at the end)',
    );
  });

  it.each([
    ['PUBLIC_URL', 'https://desk.example.com'],
    ['PUBLIC_URL', 'https://DESK.example.com:443/'],
    ['PUBLIC_URL', 'https://desk.example.com:8443'],
    ['PUBLIC_URL', 'https://desk.example.com.'],
    ['API_PUBLIC_URL', 'https://desk.example.com/api'],
  ])('fails the boot when its host is that of %s (%s), whatever the port: nothing but the public pages would answer there', (variable, value) => {
    const error = refused({ CUSTOMER_PUBLIC_URL: 'https://desk.example.com', [variable]: value });
    expect([error.variables, error.message]).toEqual([['CUSTOMER_PUBLIC_URL'], `Invalid environment configuration: CUSTOMER_PUBLIC_URL (the same host as ${variable})`]);
  });

  it('leaves a broken address of the installation to its own parser', () => {
    expect(parseCustomerPublicUrlEnv({ CUSTOMER_PUBLIC_URL: 'https://academia.example.com', PUBLIC_URL: 'https://desk.example.com', API_PUBLIC_URL: 'nada' })).toEqual({ url: 'https://academia.example.com' });
  });
});
