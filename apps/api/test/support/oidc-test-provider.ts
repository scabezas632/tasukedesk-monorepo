import { createHash, randomBytes } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import type { CryptoKey, JSONWebKeySet } from 'jose';
import type { GuardedFetch } from '../../src/shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { Clock } from '../../src/shared/kernel/clock.js';

/** A client registered at the test provider, as the organization registered Tasuke there. */
export interface TestClient {
  readonly clientId: string;
  readonly method: 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt';
  readonly secret?: string;
  /** `private_key_jwt`: where the provider reads the client's public keys (Tasuke publishes them). */
  readonly jwks?: () => Promise<JSONWebKeySet>;
}

/** Who signs in at the provider, and what the ID token says of them besides `sub`. */
export interface TestSignIn {
  readonly subject: string;
  readonly claims?: Record<string, unknown>;
  /** Plays a provider that signs a nonce other than the one asked for. */
  readonly nonce?: string;
}

interface IssuedCode {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly nonce: string;
  readonly signIn: TestSignIn;
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * An OpenID provider for the API's e2e tests, served through the guarded fetch the app is given (no network, no port): discovery, a token endpoint that checks what a real
 * provider checks (the client authentication of the registered method, the code single use and bound to its client, redirect URI and PKCE S256 challenge, RFC 7523 assertions
 * verified with the keys the client publishes) and the key set its ID tokens are signed with. `authorize` plays the browser at the authorization endpoint.
 */
export class OidcTestProvider {
  readonly requests: string[] = [];
  /** Plays a token endpoint that cannot answer (a 500), until set back. */
  tokenEndpointDown = false;
  private readonly codes = new Map<string, IssuedCode>();
  private readonly clients = new Map<string, TestClient>();
  private readonly assertionIds = new Set<string>();

  private constructor(
    readonly issuer: string,
    private readonly key: CryptoKey,
    private readonly jwks: JSONWebKeySet,
    private readonly clock: Clock,
  ) {}

  static async start(issuer: string, clock: Clock): Promise<OidcTestProvider> {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    return new OidcTestProvider(issuer, privateKey, { keys: [{ ...(await exportJWK(publicKey)), kid: 'idp-1', alg: 'RS256', use: 'sig' }] }, clock);
  }

  get origin(): string {
    return new URL(this.issuer).origin;
  }

  register(client: TestClient): void {
    this.clients.set(client.clientId, client);
  }

  /** The browser at the authorization endpoint: the person signs in and is sent back with a code. Refuses what a provider refuses before any code is issued. */
  authorize(authorizationUrl: string, signIn: TestSignIn): { readonly code: string; readonly state: string; readonly redirectUri: string } {
    const url = new URL(authorizationUrl);
    if (`${url.origin}${url.pathname}` !== `${this.origin}/authorize`) throw new Error(`not this provider's authorization endpoint: ${url.origin}${url.pathname}`);
    const param = (name: string): string => {
      const value = url.searchParams.get(name);
      if (value === null) throw new Error(`missing ${name}`);
      return value;
    };
    if (param('response_type') !== 'code' || param('code_challenge_method') !== 'S256' || !param('scope').split(' ').includes('openid')) throw new Error('not an OIDC code flow with PKCE S256');
    if (!this.clients.has(param('client_id'))) throw new Error('unknown client');
    const code = randomBytes(24).toString('base64url');
    this.codes.set(code, { clientId: param('client_id'), redirectUri: param('redirect_uri'), challenge: param('code_challenge'), nonce: param('nonce'), signIn });
    return { code, state: param('state'), redirectUri: param('redirect_uri') };
  }

  /** An ID token this provider would issue to `clientId` for `subject`, outside any attempt: what a thief or a replay would bring. */
  async idTokenFor(clientId: string, subject: string): Promise<string> {
    const now = Math.floor(this.clock.now().getTime() / 1000);
    return new SignJWT({ nonce: 'any', jti: randomBytes(8).toString('hex') }).setProtectedHeader({ alg: 'RS256', kid: 'idp-1' }).setIssuer(this.issuer).setAudience(clientId).setSubject(subject).setIssuedAt(now).setExpirationTime(now + 60).sign(this.key);
  }

  /** What the app's guarded fetch reaches: this provider's URLs only. */
  readonly fetch: GuardedFetch = async (url, init) => {
    this.requests.push(`${init.method ?? 'GET'} ${url}`);
    if (url === `${this.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`) {
      return json(200, {
        issuer: this.issuer, authorization_endpoint: `${this.origin}/authorize`, token_endpoint: `${this.origin}/token`, jwks_uri: `${this.origin}/keys`,
        response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'],
      });
    }
    if (url === `${this.origin}/keys`) return json(200, this.jwks);
    if (url === `${this.origin}/token` && init.method === 'POST' && this.tokenEndpointDown) {
      this.codes.delete(new URLSearchParams(init.body ?? '').get('code') ?? ''); // a provider spends the code even when it then fails
      return json(500, { error: 'server_error' });
    }
    if (url === `${this.origin}/token` && init.method === 'POST') return this.token(new URLSearchParams(init.body ?? ''), new Headers(init.headers));
    return json(404, { error: 'not_found' });
  };

  private async token(form: URLSearchParams, headers: Headers): Promise<Response> {
    const issued = this.codes.get(form.get('code') ?? '');
    this.codes.delete(form.get('code') ?? ''); // single use, whatever happens next
    if (issued === undefined || form.get('grant_type') !== 'authorization_code') return json(400, { error: 'invalid_grant' });
    const client = this.clients.get(issued.clientId);
    if (client === undefined || !(await this.authenticates(client, form, headers))) return json(401, { error: 'invalid_client' });
    if (form.get('redirect_uri') !== issued.redirectUri) return json(400, { error: 'invalid_grant' });
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (challenge !== issued.challenge) return json(400, { error: 'invalid_grant' });
    const now = Math.floor(this.clock.now().getTime() / 1000);
    const idToken = await new SignJWT({ nonce: issued.signIn.nonce ?? issued.nonce, ...issued.signIn.claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'idp-1' })
      .setIssuer(this.issuer)
      .setAudience(client.clientId)
      .setSubject(issued.signIn.subject)
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(this.key);
    return json(200, { access_token: 'provider-access-token', token_type: 'Bearer', expires_in: 300, id_token: idToken });
  }

  private async authenticates(client: TestClient, form: URLSearchParams, headers: Headers): Promise<boolean> {
    if (client.method === 'client_secret_basic') {
      const expected = `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.secret ?? '')}`).toString('base64')}`;
      return headers.get('authorization') === expected && !form.has('client_secret');
    }
    if (client.method === 'client_secret_post') return form.get('client_id') === client.clientId && form.get('client_secret') === client.secret && !headers.has('authorization');
    if (form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || client.jwks === undefined) return false;
    try {
      const { payload } = await jwtVerify(form.get('client_assertion') ?? '', createLocalJWKSet(await client.jwks()), {
        issuer: client.clientId, subject: client.clientId, audience: `${this.origin}/token`, algorithms: ['RS256'], currentDate: this.clock.now(), requiredClaims: ['jti', 'exp'],
      });
      if (typeof payload.jti !== 'string' || this.assertionIds.has(payload.jti)) return false; // RFC 7523 §3: an assertion is used once
      this.assertionIds.add(payload.jti);
      return true;
    } catch {
      return false;
    }
  }
}
