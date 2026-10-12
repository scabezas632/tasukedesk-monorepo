import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseApiPublicUrlEnv } from '../api-public-url.config.js';

/** F65: where the API is reached from outside (`API_PUBLIC_URL`), so it can say the public URLs it serves (the client key set of a provider). Optional. */
describe('parseApiPublicUrlEnv (F65)', () => {
  it('is absent when the variable is not set or blank', () => {
    expect(parseApiPublicUrlEnv({})).toEqual({});
    expect(parseApiPublicUrlEnv({ API_PUBLIC_URL: '  ' })).toEqual({});
  });

  it.each([
    ['https://api.desk.example.com', 'https://api.desk.example.com'],
    ['https://api.desk.example.com/', 'https://api.desk.example.com'],
    ['https://desk.example.com/api/', 'https://desk.example.com/api'],
    ['http://localhost:3000', 'http://localhost:3000'],
  ])('reads %s as %s (no trailing slash)', (raw, publicUrl) => {
    expect(parseApiPublicUrlEnv({ API_PUBLIC_URL: raw })).toEqual({ publicUrl });
  });

  it.each(['api.desk.example.com', 'http://api.desk.example.com', 'ftp://api.desk.example.com', 'https://api.desk.example.com/?x=1', 'https://api.desk.example.com/#x', 'https://user:pw@api.desk.example.com'])(
    'fails the boot for %s, naming the variable only',
    (raw) => {
      expect(() => parseApiPublicUrlEnv({ API_PUBLIC_URL: raw })).toThrow(new InvalidEnvironmentError(['API_PUBLIC_URL']));
    },
  );

  it('is PUBLIC_URL when it is not set itself (ADR-0052: /v1 is routed to the API on the one public address)', () => {
    expect(parseApiPublicUrlEnv({ PUBLIC_URL: 'https://desk.example.com/' })).toEqual({ publicUrl: 'https://desk.example.com' });
    expect(parseApiPublicUrlEnv({ PUBLIC_URL: 'https://desk.example.com', API_PUBLIC_URL: 'https://api.desk.example.com' })).toEqual({ publicUrl: 'https://api.desk.example.com' });
  });
});
