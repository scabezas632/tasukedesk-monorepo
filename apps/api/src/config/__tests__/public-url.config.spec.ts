import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../env.js';
import { parsePublicUrlEnv, publicUrlDerived } from '../public-url.config.js';

/**
 * ADR-0052 §2: the one public address of a self-hosted installation (`PUBLIC_URL`), the origin the panel is served from and `/v1` is routed to the API on. Optional; an
 * origin only, https, or plain http on this machine (port-forward, local development).
 */
describe('PUBLIC_URL (ADR-0052)', () => {
  it('is absent when the variable is not set or blank', () => {
    expect(parsePublicUrlEnv({})).toBeUndefined();
    expect(parsePublicUrlEnv({ PUBLIC_URL: '  ' })).toBeUndefined();
  });

  it.each([
    ['https://desk.example.com', 'https://desk.example.com'],
    ['https://desk.example.com/', 'https://desk.example.com'],
    ['https://Desk.Example.com:8443', 'https://desk.example.com:8443'],
    ['http://localhost:3001', 'http://localhost:3001'],
    ['http://127.0.0.1:3001/', 'http://127.0.0.1:3001'],
  ])('reads %s as the origin %s', (raw, origin) => {
    expect(parsePublicUrlEnv({ PUBLIC_URL: raw })).toBe(origin);
  });

  it.each([
    'desk.example.com',
    'http://desk.example.com',
    'ftp://desk.example.com',
    'https://desk.example.com/desk',
    'https://desk.example.com/?x=1',
    'https://desk.example.com/#x',
    'https://user:pw@desk.example.com',
  ])('fails the boot for %s, naming the variable only', (raw) => {
    expect(() => parsePublicUrlEnv({ PUBLIC_URL: raw })).toThrow(new InvalidEnvironmentError(['PUBLIC_URL']));
  });

  it('derives an address from it only when the explicit variable is not set (the explicit one wins)', () => {
    const derive = (env: NodeJS.ProcessEnv): string | undefined => publicUrlDerived(env, 'API_PUBLIC_URL', (origin) => `${origin}/derived`);
    expect(derive({ PUBLIC_URL: 'https://desk.example.com' })).toBe('https://desk.example.com/derived');
    expect(derive({ PUBLIC_URL: 'https://desk.example.com', API_PUBLIC_URL: 'https://api.example.com' })).toBe('https://api.example.com');
    expect(derive({ PUBLIC_URL: 'https://desk.example.com', API_PUBLIC_URL: '  ' })).toBe('https://desk.example.com/derived');
    expect(derive({})).toBeUndefined();
  });
});
