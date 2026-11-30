import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { LINEAR_ENDPOINTS, parseLinearEnv } from '../linear.config.js';

const client = { LINEAR_OAUTH_CLIENT_ID: 'linear-client', LINEAR_OAUTH_CLIENT_SECRET: 'linear-secret' };

const refusedVariables = (env: NodeJS.ProcessEnv): readonly string[] => {
  try {
    parseLinearEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error.variables;
    throw error;
  }
  throw new Error('The environment was accepted');
};

/** ADR-0124 §1: the installation's Linear OAuth app, from `LINEAR_*`. */
describe('parseLinearEnv', () => {
  it('leaves the integration off without a client, with Linear endpoints', () => {
    expect(parseLinearEnv({})).toEqual({ oauth: undefined, webhookSecret: undefined, endpoints: LINEAR_ENDPOINTS, panelUrl: undefined });
    expect(LINEAR_ENDPOINTS).toEqual({
      authorizationUrl: 'https://linear.app/oauth/authorize',
      tokenUrl: 'https://api.linear.app/oauth/token',
      revokeUrl: 'https://api.linear.app/oauth/revoke',
      graphqlUrl: 'https://api.linear.app/graphql',
    });
  });

  it('derives the redirect URI from PUBLIC_URL: the panel callback', () => {
    expect(parseLinearEnv({ ...client, PUBLIC_URL: 'https://desk.example.com' }).oauth).toEqual({ clientId: 'linear-client', clientSecret: 'linear-secret', redirectUri: 'https://desk.example.com/integrations/linear/callback' });
  });

  it("links tickets to the panel at PUBLIC_URL, a single installation's one address, and to none in hosted mode (each organization has its own)", () => {
    expect(parseLinearEnv({ PUBLIC_URL: 'https://desk.example.com' }).panelUrl).toBe('https://desk.example.com');
    expect(parseLinearEnv({ PUBLIC_URL: 'https://desk.example.com', TENANCY_MODE: 'hosted' }).panelUrl).toBeUndefined();
  });

  it('takes an explicit redirect URI over PUBLIC_URL', () => {
    expect(parseLinearEnv({ ...client, PUBLIC_URL: 'https://desk.example.com', LINEAR_OAUTH_REDIRECT_URI: 'http://localhost:3001/integrations/linear/callback' }).oauth?.redirectUri).toBe('http://localhost:3001/integrations/linear/callback');
  });

  it.each([
    ['the id without the secret', { LINEAR_OAUTH_CLIENT_ID: 'x', PUBLIC_URL: 'https://desk.example.com' }, ['LINEAR_OAUTH_CLIENT_SECRET']],
    ['the secret without the id', { LINEAR_OAUTH_CLIENT_SECRET: 'x', PUBLIC_URL: 'https://desk.example.com' }, ['LINEAR_OAUTH_CLIENT_ID']],
    ['a redirect URI without a client', { LINEAR_OAUTH_REDIRECT_URI: 'https://desk.example.com/integrations/linear/callback' }, ['LINEAR_OAUTH_CLIENT_ID', 'LINEAR_OAUTH_CLIENT_SECRET']],
    ['a template placeholder as the id', { ...client, LINEAR_OAUTH_CLIENT_ID: '<client id>', PUBLIC_URL: 'https://desk.example.com' }, ['LINEAR_OAUTH_CLIENT_ID']],
    ['a template placeholder as the secret', { ...client, LINEAR_OAUTH_CLIENT_SECRET: '<client secret>', PUBLIC_URL: 'https://desk.example.com' }, ['LINEAR_OAUTH_CLIENT_SECRET']],
    ['a client with no redirect URI and no PUBLIC_URL', client, ['LINEAR_OAUTH_REDIRECT_URI']],
    ['a client in hosted mode without an explicit redirect URI', { ...client, TENANCY_MODE: 'hosted', PUBLIC_URL: 'https://desk.example.com' }, ['LINEAR_OAUTH_REDIRECT_URI']],
    ['a plain http redirect URI off loopback', { ...client, LINEAR_OAUTH_REDIRECT_URI: 'http://desk.example.com/integrations/linear/callback' }, ['LINEAR_OAUTH_REDIRECT_URI']],
    ['a redirect URI with a fragment', { ...client, LINEAR_OAUTH_REDIRECT_URI: 'https://desk.example.com/cb#x' }, ['LINEAR_OAUTH_REDIRECT_URI']],
    ['an endpoint that is no URL', { LINEAR_OAUTH_TOKEN_URL: 'not a url' }, ['LINEAR_OAUTH_TOKEN_URL']],
    ['a template placeholder as the webhook secret', { LINEAR_WEBHOOK_SECRET: '<webhook signing secret>' }, ['LINEAR_WEBHOOK_SECRET']],
  ])('refuses %s, naming the variable', (_, env, variables) => {
    expect(refusedVariables(env)).toEqual(variables);
  });

  it("reads the webhooks' signing secret (ADR-0124 §7), trimmed, with or without an OAuth app; unset, it is undefined", () => {
    expect(parseLinearEnv({ LINEAR_WEBHOOK_SECRET: '  lin_wh_secret  ' }).webhookSecret).toBe('lin_wh_secret');
    expect(parseLinearEnv({ ...client, PUBLIC_URL: 'https://desk.example.com', LINEAR_WEBHOOK_SECRET: 'lin_wh_secret' }).webhookSecret).toBe('lin_wh_secret');
    expect(parseLinearEnv({ LINEAR_WEBHOOK_SECRET: '   ' }).webhookSecret).toBeUndefined();
  });

  it('accepts an explicit redirect URI in hosted mode', () => {
    expect(parseLinearEnv({ ...client, TENANCY_MODE: 'hosted', LINEAR_OAUTH_REDIRECT_URI: 'https://panel.example.com/integrations/linear/callback' }).oauth?.redirectUri).toBe('https://panel.example.com/integrations/linear/callback');
  });

  it('points the endpoints at a fake on this machine (tests only)', () => {
    const env = {
      LINEAR_OAUTH_AUTHORIZATION_URL: 'http://127.0.0.1:3626/oauth/authorize',
      LINEAR_OAUTH_TOKEN_URL: 'http://127.0.0.1:3626/oauth/token',
      LINEAR_OAUTH_REVOKE_URL: 'http://127.0.0.1:3626/oauth/revoke',
      LINEAR_API_URL: 'http://127.0.0.1:3626/graphql',
    };
    expect(parseLinearEnv(env).endpoints).toEqual({ authorizationUrl: env.LINEAR_OAUTH_AUTHORIZATION_URL, tokenUrl: env.LINEAR_OAUTH_TOKEN_URL, revokeUrl: env.LINEAR_OAUTH_REVOKE_URL, graphqlUrl: env.LINEAR_API_URL });
  });

  it('never names a value in its error', () => {
    expect.assertions(1);
    try {
      parseLinearEnv({ LINEAR_OAUTH_CLIENT_ID: 'very-secret-id', LINEAR_WEBHOOK_SECRET: '<very-secret-webhook>' });
    } catch (error) {
      expect(String(error)).not.toMatch(/very-secret/);
    }
  });
});
