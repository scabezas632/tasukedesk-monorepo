import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { parseGmailEnv } from '../gmail.config.js';

const configured = { GMAIL_OAUTH_CLIENT_ID: '123.apps.googleusercontent.com', GMAIL_OAUTH_CLIENT_SECRET: 'GOCSPX-secret', GMAIL_OAUTH_REDIRECT_URI: 'https://desk.acme.example.com/settings/mailboxes/callback' };

describe('the Gmail settings of the installation (ADR-0048 §2)', () => {
  it('is off without an OAuth client, polling every 15 seconds, against Google itself', () => {
    expect(parseGmailEnv({})).toEqual({
      oauth: undefined,
      pollIntervalSeconds: 15,
      endpoints: { authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', revokeUrl: 'https://oauth2.googleapis.com/revoke', gmailApiUrl: 'https://gmail.googleapis.com' },
    });
  });

  it('reads the OAuth client and the redirect URI of the panel', () => {
    expect(parseGmailEnv({ ...configured, GMAIL_POLL_INTERVAL_SECONDS: '30' })).toMatchObject({
      oauth: { clientId: '123.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret', redirectUri: 'https://desk.acme.example.com/settings/mailboxes/callback' },
      pollIntervalSeconds: 30,
    });
  });

  it('derives the redirect URI from PUBLIC_URL when it is not set; an explicit one wins (ADR-0052 §2)', () => {
    const { GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET } = configured;
    expect(parseGmailEnv({ GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET, PUBLIC_URL: 'https://desk.acme.example.com' }).oauth?.redirectUri).toBe('https://desk.acme.example.com/mailboxes/callback');
    expect(parseGmailEnv({ ...configured, PUBLIC_URL: 'https://desk.acme.example.com' }).oauth?.redirectUri).toBe(configured.GMAIL_OAUTH_REDIRECT_URI);
    expect(parseGmailEnv({ PUBLIC_URL: 'https://desk.acme.example.com' }).oauth).toBeUndefined(); // PUBLIC_URL alone connects nothing
  });

  it('gives the redirect URI of the installation without a client, for one saved from the panel (ADR-0052 §5)', () => {
    expect(parseGmailEnv({ PUBLIC_URL: 'https://desk.example.com' })).toMatchObject({ oauth: undefined, redirectUri: 'https://desk.example.com/mailboxes/callback' });
    expect(parseGmailEnv({}).redirectUri).toBeUndefined();
    expect(parseGmailEnv(configured).redirectUri).toBe(configured.GMAIL_OAUTH_REDIRECT_URI);
  });

  it('gives the panel the replies are read against (ADR-0108 §8): PUBLIC_URL in single mode, none in hosted mode, where each organization has its own', () => {
    expect(parseGmailEnv({ PUBLIC_URL: 'https://desk.example.com' }).panelUrl).toBe('https://desk.example.com');
    expect(parseGmailEnv({}).panelUrl).toBeUndefined();
    expect(parseGmailEnv({ PUBLIC_URL: 'https://desk.example.com', TENANCY_MODE: 'hosted' }).panelUrl).toBeUndefined();
  });

  it('allows a loopback http redirect URI (a panel on this machine) and test endpoints', () => {
    const config = parseGmailEnv({ ...configured, GMAIL_OAUTH_REDIRECT_URI: 'http://localhost:3001/settings/mailboxes/callback', GMAIL_API_URL: 'http://127.0.0.1:3625', GMAIL_OAUTH_TOKEN_URL: 'http://127.0.0.1:3625/token' });
    expect(config.endpoints).toMatchObject({ gmailApiUrl: 'http://127.0.0.1:3625', tokenUrl: 'http://127.0.0.1:3625/token' });
  });

  it.each<[string, Record<string, string>, string[]]>([
    ['a client id without its secret', { GMAIL_OAUTH_CLIENT_ID: 'x', GMAIL_OAUTH_REDIRECT_URI: configured.GMAIL_OAUTH_REDIRECT_URI }, ['GMAIL_OAUTH_CLIENT_SECRET']],
    ['a client without a redirect URI nor PUBLIC_URL', { GMAIL_OAUTH_CLIENT_ID: 'x', GMAIL_OAUTH_CLIENT_SECRET: 'y' }, ['GMAIL_OAUTH_REDIRECT_URI']],
    ['a secret still the placeholder of the template', { ...configured, GMAIL_OAUTH_CLIENT_SECRET: '<client secret>' }, ['GMAIL_OAUTH_CLIENT_SECRET']],
    ['a redirect URI on plain http to another host', { ...configured, GMAIL_OAUTH_REDIRECT_URI: 'http://desk.acme.example.com/cb' }, ['GMAIL_OAUTH_REDIRECT_URI']],
    ['a redirect URI with a fragment', { ...configured, GMAIL_OAUTH_REDIRECT_URI: 'https://desk.acme.example.com/cb#x' }, ['GMAIL_OAUTH_REDIRECT_URI']],
    ['a poll interval under 5 seconds', { GMAIL_POLL_INTERVAL_SECONDS: '1' }, ['GMAIL_POLL_INTERVAL_SECONDS']],
    ['an endpoint that is not a URL', { GMAIL_API_URL: 'gmail' }, ['GMAIL_API_URL']],
  ])('fails the boot on %s, naming the variable only', (_, env, variables) => {
    try {
      parseGmailEnv(env);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidEnvironmentError);
      expect((error as InvalidEnvironmentError).variables).toEqual(variables);
      expect((error as Error).message).not.toContain('acme');
    }
  });
});
