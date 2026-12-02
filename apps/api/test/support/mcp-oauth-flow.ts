import { createHash, randomBytes } from 'node:crypto';
import { identityProviderCreatedSchema, MCP_AUTHORIZATION_BROWSER_HEADER, mcpAuthorizationBrowserCookieOf, mcpConsentDecisionSchema, mcpSignInBoundSchema, oidcAuthorizationSchema } from '@tasuke/contracts';
import type { McpClientId } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import type request from 'supertest';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { LinkAgentIdentity } from '../../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import { CLAUDE_WEB_CLIENT_ID } from '../../src/mcp/domain/mcp-oauth-clients.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import type { TestApp } from './app.js';
import { clearDirectory } from './directory.js';
import type { OidcTestProvider } from './oidc-test-provider.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';

const SECRET = 'CANARY-CLIENT-SECRET';

/** The OAuth client the flow plays: its client id and the redirect URI it asks the code to come back to. Claude web unless a test names another (ADR-0132 §2). */
export interface McpOAuthTestClient {
  readonly clientId: string;
  readonly redirectUri: string;
}
const CLAUDE_WEB: McpOAuthTestClient = { clientId: CLAUDE_WEB_CLIENT_ID, redirectUri: 'https://claude.ai/api/mcp/auth_callback' };
const ROOT = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

export interface McpOAuthTokens {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly scope: string;
}

/** The organization of an MCP OAuth e2e test after `reset`: a tenant admin's panel headers, Ada (linked at the OIDC provider) and `claude` enabled. */
export interface McpOAuthWorld {
  readonly admin: Record<string, string>;
  readonly adaId: string;
  readonly adaPanel: Record<string, string>;
  readonly providerId: string;
}

/**
 * The whole authorization of ADR-0103 §2 through the real app, as Claude and the panel run it: `/v1/oauth/authorize`, the panel's sign-in at the organization's
 * provider, the approval, and the code traded for tokens at `/v1/oauth/token`. Shared by the e2e specs of the `/v1/mcp` gate and of «IAs conectadas».
 */
export class McpOAuthFlow {
  private readonly verifier = randomBytes(32).toString('base64url');

  constructor(
    private readonly testApp: TestApp,
    private readonly http: ReturnType<typeof request>,
    private readonly idp: OidcTestProvider,
    private readonly origin: string,
    private readonly issuer: string,
  ) {}

  private get callback(): string {
    return `${this.origin}/auth/callback`;
  }

  /** Empties what the flow writes and builds the world again, with these `mcpClients` enabled (Claude alone unless a test says more). */
  async reset(enabled: readonly McpClientId[] = ['claude']): Promise<McpOAuthWorld> {
    const data = this.testApp.get<Connection>(MONGO_CONNECTION);
    await Promise.all(['agents', 'agent_identity_providers', 'platform_admin_guard', 'outbox', 'integration_settings', 'mcp_authorization_codes', 'mcp_grants'].map((name) => data.collection(name).deleteMany({})));
    await clearDirectory(this.testApp);
    await Promise.all(['agent_sessions', 'agent_sign_in_attempts', 'mcp_authorization_transactions'].map((name) => this.testApp.get<Connection>(DIRECTORY_CONNECTION).collection(name).deleteMany({})));
    const tokens = this.testApp.get<AgentTokenIssuer>(AGENT_TOKENS);
    const { agentId } = expectOk(await this.testApp.get(RegisterAgent).execute({ actor: ROOT, displayName: 'Tenant Admin' }));
    await data.collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    const admin = { Authorization: `Bearer ${(await tokens.issue(agentId, TEST_TENANT_ID)).accessToken}` };
    const adaId = expectOk(await this.testApp.get(RegisterAgent).execute({ actor: ROOT, displayName: 'Ada' })).agentId;
    this.idp.register({ clientId: 'tasuke-acme', method: 'client_secret_basic', secret: SECRET });
    const body = { kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: this.issuer, clientId: 'tasuke-acme', clientAuthMethod: 'client_secret_basic', clientSecret: SECRET, redirectUris: [this.callback] };
    const providerId = identityProviderCreatedSchema.parse((await this.http.post('/v1/identity-providers').set(admin).send(body).expect(201)).body).id;
    expectOk(await this.testApp.get(LinkAgentIdentity).execute({ actor: ROOT, agentId: adaId, provider: 'acme-entra', subject: 'subject-of-ada' }));
    await this.http.put('/v1/mcp-clients').set(admin).send({ clients: enabled.map((client) => ({ client })) }).expect(200);
    return { admin, adaId, adaPanel: { Authorization: `Bearer ${(await tokens.issue(adaId, TEST_TENANT_ID)).accessToken}` }, providerId };
  }

  /** Ada authorizes the client (Claude web by default) for these scopes and the client trades the code: the tokens of a new grant. */
  async tokens(scope = 'mcp:tickets', client: McpOAuthTestClient = CLAUDE_WEB): Promise<McpOAuthTokens> {
    const query = {
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      code_challenge: createHash('sha256').update(this.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: `${this.origin}/v1/mcp`,
      scope,
      state: 'client-state',
    };
    const started = await this.http.get('/v1/oauth/authorize').query(query).expect(302);
    const transaction = new URL(started.headers['location'] ?? '', this.origin).searchParams.get('transaction') ?? '';
    const cookie = ([] as string[]).concat(started.headers['set-cookie'] ?? []).find((entry) => entry.startsWith(`${mcpAuthorizationBrowserCookieOf(transaction)}=`)) ?? '';
    const browser = { [MCP_AUTHORIZATION_BROWSER_HEADER]: cookie.split(';')[0]?.split('=')[1] ?? '' };
    const begun = oidcAuthorizationSchema.parse((await this.http.post(`/v1/oauth/transactions/${transaction}/sign-in`).set(browser).send({ provider: 'acme-entra', redirectUri: this.callback }).expect(201)).body);
    const { code: providerCode, state } = this.idp.authorize(begun.authorizationUrl, { subject: 'subject-of-ada' });
    const { csrfToken } = mcpSignInBoundSchema.parse((await this.http.post(`/v1/oauth/transactions/${transaction}/identity`).set(browser).send({ state, code: providerCode }).expect(200)).body);
    const { redirectTo } = mcpConsentDecisionSchema.parse((await this.http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200)).body);
    const code = new URL(redirectTo).searchParams.get('code') ?? '';
    const form = { grant_type: 'authorization_code', code, code_verifier: this.verifier, redirect_uri: client.redirectUri, client_id: client.clientId, resource: `${this.origin}/v1/mcp` };
    return (await this.http.post('/v1/oauth/token').type('form').send(form).expect(200)).body as McpOAuthTokens;
  }

  /** The client refreshes: the next pair of the same grant. */
  async refresh(refreshToken: string, client: McpOAuthTestClient = CLAUDE_WEB): Promise<request.Response> {
    return this.http.post('/v1/oauth/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.clientId });
  }
}
