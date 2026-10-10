import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import type { CryptoKey, JWTVerifyGetKey } from 'jose';

/** A client registered at this provider (`DEV_IDP_OIDC_CLIENTS`), as an organization registers Tasuke at its own provider. */
export interface OidcClient {
  readonly clientId: string;
  /** `client_secret_basic` or `client_secret_post`. */
  readonly secret?: string;
  /** `private_key_jwt`: where the client publishes its public keys (Tasuke's `/v1/auth/oidc/{tenant}/{provider}/jwks`). */
  readonly jwksUri?: string;
  /** Exactly the redirect URIs it may name. */
  readonly redirectUris: readonly string[];
}

export interface AuthorizationRequest {
  readonly client: OidcClient;
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
}

interface IssuedCode extends AuthorizationRequest {
  readonly subject: string;
  readonly email: string;
  readonly expiresAt: number;
}

/** What a request to this provider did wrong, as RFC 6749 names it (and the HTTP status of the token endpoint's answer). */
export class OidcError extends Error {
  constructor(
    readonly error: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unauthorized_client' | 'unsupported_grant_type',
    readonly status: number,
    description: string,
  ) {
    super(description);
  }
}

const CODE_LIFETIME_MS = 60_000;
const ID_TOKEN_LIFETIME_SECONDS = 300;
const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VALUE = /^[\x21-\x7e]{1,512}$/;

const clientIdOf = (value: string | null): string => value ?? '';

/**
 * The OpenID Connect authorization code flow of the development identity provider (ADR-0046 §3): what the API's OIDC client meets at a real provider, for local development
 * and CI only. Strict like a real one: registered clients and exact redirect URIs, PKCE S256 required, codes used once within a minute, the client authenticated as it was
 * registered (`client_secret_basic`, `client_secret_post` or `private_key_jwt` with assertions verified against the client's published keys and used once).
 */
export class DevOidcProvider {
  private readonly codes = new Map<string, IssuedCode>();
  private readonly assertions = new Set<string>();
  private readonly keySets = new Map<string, JWTVerifyGetKey>();

  constructor(
    private readonly clients: readonly OidcClient[],
    private readonly signing: { readonly key: CryptoKey; readonly kid: string; readonly alg: string },
    private readonly now: () => Date,
  ) {}

  discovery(issuer: string, origin: string): Record<string, unknown> {
    return {
      issuer,
      authorization_endpoint: `${origin}/oidc/authorize`,
      token_endpoint: `${origin}/oidc/token`,
      jwks_uri: `${origin}/.well-known/jwks.json`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      subject_types_supported: ['public'],
      scopes_supported: ['openid', 'email', 'profile'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'],
      token_endpoint_auth_signing_alg_values_supported: ['RS256', 'ES256'],
      id_token_signing_alg_values_supported: [this.signing.alg],
    };
  }

  /** The parameters of an authorization request, checked before anybody is shown a page: a client and redirect URI that are not registered never get one. */
  authorizationRequest(params: URLSearchParams): AuthorizationRequest {
    const client = this.clients.find((candidate) => candidate.clientId === params.get('client_id'));
    if (client === undefined) throw new OidcError('unauthorized_client', 400, 'Unknown client_id.');
    const redirectUri = params.get('redirect_uri') ?? '';
    if (!client.redirectUris.includes(redirectUri)) throw new OidcError('invalid_request', 400, 'redirect_uri is not registered for this client.');
    if (params.get('response_type') !== 'code') throw new OidcError('invalid_request', 400, 'Only response_type=code is supported.');
    if (!(params.get('scope') ?? '').split(' ').includes('openid')) throw new OidcError('invalid_request', 400, 'The scope must include openid.');
    if (params.get('code_challenge_method') !== 'S256' || !CHALLENGE.test(params.get('code_challenge') ?? '')) throw new OidcError('invalid_request', 400, 'PKCE S256 is required.');
    const [state, nonce] = [params.get('state') ?? '', params.get('nonce') ?? ''];
    if (!VALUE.test(state) || !VALUE.test(nonce)) throw new OidcError('invalid_request', 400, 'state and nonce are required.');
    return { client, redirectUri, state, nonce, codeChallenge: params.get('code_challenge') ?? '' };
  }

  /** The person signed in: a code for the redirect URI, valid for a minute, once. */
  issueCode(request: AuthorizationRequest, subject: string, email: string): string {
    const code = randomBytes(24).toString('base64url');
    this.codes.set(code, { ...request, subject, email, expiresAt: this.now().getTime() + CODE_LIFETIME_MS });
    return code;
  }

  /** The token endpoint: answers the token response (RFC 6749 §5.1), or throws an `OidcError` for the error response (§5.2). */
  async token(form: URLSearchParams, authorization: string | undefined, tokenEndpoint: string, issuer: string): Promise<Record<string, unknown>> {
    if (form.get('grant_type') !== 'authorization_code') throw new OidcError('unsupported_grant_type', 400, 'Only authorization_code is supported.');
    const code = form.get('code') ?? '';
    const issued = this.codes.get(code);
    this.codes.delete(code); // used once, whatever happens next
    const client = await this.authenticate(form, authorization, tokenEndpoint);
    if (issued === undefined || issued.expiresAt <= this.now().getTime() || issued.client.clientId !== client.clientId) throw new OidcError('invalid_grant', 400, 'The code is unknown, used or expired.');
    if (form.get('redirect_uri') !== issued.redirectUri) throw new OidcError('invalid_grant', 400, 'redirect_uri does not match the authorization request.');
    if (createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== issued.codeChallenge) throw new OidcError('invalid_grant', 400, 'The code_verifier does not match.');
    const now = Math.floor(this.now().getTime() / 1000);
    const idToken = await new SignJWT({ nonce: issued.nonce, email: issued.email, email_verified: true, name: issued.email.split('@')[0] ?? issued.subject })
      .setProtectedHeader({ alg: this.signing.alg, kid: this.signing.kid })
      .setIssuer(issuer)
      .setAudience(client.clientId)
      .setSubject(issued.subject)
      .setIssuedAt(now)
      .setExpirationTime(now + ID_TOKEN_LIFETIME_SECONDS)
      .sign(this.signing.key);
    return { access_token: randomUUID(), token_type: 'Bearer', expires_in: ID_TOKEN_LIFETIME_SECONDS, id_token: idToken };
  }

  private async authenticate(form: URLSearchParams, authorization: string | undefined, tokenEndpoint: string): Promise<OidcClient> {
    const refuse = (): never => {
      throw new OidcError('invalid_client', 401, 'Client authentication failed.');
    };
    if (authorization?.startsWith('Basic ') === true) {
      const [id = '', secret = ''] = Buffer.from(authorization.slice(6), 'base64').toString('utf8').split(':').map((part) => decodeURIComponent(part.replaceAll('+', ' ')));
      const client = this.clients.find((candidate) => candidate.clientId === id);
      return client?.secret !== undefined && client.secret === secret ? client : refuse();
    }
    const client = this.clients.find((candidate) => candidate.clientId === clientIdOf(form.get('client_id')));
    if (client === undefined) return refuse();
    if (form.get('client_assertion_type') === ASSERTION_TYPE) {
      if (client.jwksUri === undefined) return refuse();
      try {
        const { payload } = await jwtVerify(form.get('client_assertion') ?? '', this.keysOf(client.jwksUri), {
          issuer: client.clientId, subject: client.clientId, audience: tokenEndpoint, currentDate: this.now(), requiredClaims: ['jti', 'exp'],
        });
        if (typeof payload.jti !== 'string' || this.assertions.has(payload.jti)) return refuse();
        this.assertions.add(payload.jti);
        return client;
      } catch {
        return refuse();
      }
    }
    return client.secret !== undefined && form.get('client_secret') === client.secret ? client : refuse();
  }

  private keysOf(jwksUri: string): JWTVerifyGetKey {
    const known = this.keySets.get(jwksUri);
    if (known !== undefined) return known;
    const created = createRemoteJWKSet(new URL(jwksUri));
    this.keySets.set(jwksUri, created);
    return created;
  }
}
