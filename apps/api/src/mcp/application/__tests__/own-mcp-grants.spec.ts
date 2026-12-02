import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMcpGrantRepository } from '../../../../test/in-memory/in-memory-mcp-grant.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { PersonalAccessTokenNotAllowedError } from '../../../identity/domain/personal-access-token.errors.js';
import { McpGrant } from '../../domain/mcp-grant.js';
import { InvalidMcpGrantDataError, McpGrantNotFoundError } from '../../domain/mcp-grant.errors.js';
import { ANTIGRAVITY_CLIENT_ID, CHATGPT_CLIENT_ID, CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, MCP_REMOTE_CLIENT_ID } from '../../domain/mcp-oauth-clients.js';
import type { McpOAuthClientId } from '../../domain/mcp-oauth-clients.js';
import { ListOwnMcpGrants, RevokeOwnMcpGrant } from '../own-mcp-grants.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const BOB = '00000000-0000-7000-8000-0000000000b2';
const actorOf = (agentId: string): AgentActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] });
const hash = (n: number): string => n.toString(16).padStart(64, '0');

/** ADR-0103 §7, «IAs conectadas»: the agent sees and revokes their own grants, and nobody else's. */
describe('ListOwnMcpGrants and RevokeOwnMcpGrant', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  let grants: InMemoryMcpGrantRepository;
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const issue = async (agentId: string, clientId: string, n: number, mcpClient: McpOAuthClientId = 'claude'): Promise<McpGrant> => {
    const grant = expectOk(McpGrant.issue({ agentId, mcpClient, clientId, provider: 'acme-entra', subject: `subject-${n}`, scopes: ['mcp:tickets'], tokenHash: hash(n) }, ctx()));
    expectOk(await grants.save(grant));
    return grant;
  };

  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    grants = new InMemoryMcpGrantRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the live grants of the agent with the name of their client, when they were connected and last renewed', async () => {
    const web = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
    const connectedAt = clock.now();
    clock.advance({ minutes: 20 });
    const loaded = (await grants.findById(web.id)).unwrap();
    expectOk(loaded.rotate(hash(1), hash(9), ctx()));
    expectOk(await grants.save(loaded));
    await issue(BOB, CLAUDE_CODE_CLIENT_ID, 2);
    const list = expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) }));
    expect(list).toEqual([{ grantId: web.id, client: 'claude', clientName: 'Claude', connectedAt, lastActiveAt: clock.now() }]);
  });

  it.each([
    [CHATGPT_CLIENT_ID, 'chatgpt', 'ChatGPT'],
    [ANTIGRAVITY_CLIENT_ID, 'gemini', 'Antigravity'],
    [CURSOR_CIMD_CLIENT_ID, 'cursor', 'Cursor'],
    [CURSOR_CLIENT_ID, 'cursor', 'Cursor'],
    [GEMINI_CLI_CLIENT_ID, 'gemini', 'Gemini CLI'],
    [MCP_REMOTE_CLIENT_ID, 'mcp-remote', 'mcp-remote'],
  ] as const)('ADR-0132: names a grant of %s as %s with its client, never Claude', async (clientId, client, clientName) => {
    const grant = await issue(ADA, clientId, 1, client);
    const list = expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) }));
    expect(list).toEqual([{ grantId: grant.id, client, clientName, connectedAt: clock.now(), lastActiveAt: null }]);
  });

  it('plan B: a Claude grant under the installation\'s pre-registered id is named Claude', async () => {
    await issue(ADA, 'tasuke-claude', 1);
    expect(expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) })).map(({ client, clientName }) => [client, clientName])).toEqual([['claude', 'Claude']]);
  });

  it('names a grant of another client under an id the list no longer has for its client, never Claude', async () => {
    await issue(ADA, 'https://old.example.com/client.json', 1, 'chatgpt');
    await issue(BOB, 'https://old.example.com/client.json', 2, 'gemini');
    expect(expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) })).map(({ client, clientName }) => [client, clientName])).toEqual([['chatgpt', 'ChatGPT']]);
    expect(expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(BOB) })).map(({ client, clientName }) => [client, clientName])).toEqual([['gemini', 'Gemini']]);
  });

  it('names a Claude Code grant as Claude Code, never renewed yet, and leaves out an expired one', async () => {
    await issue(ADA, CLAUDE_CODE_CLIENT_ID, 1);
    const list = expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) }));
    expect(list.map(({ clientName, lastActiveAt }) => [clientName, lastActiveAt])).toEqual([['Claude Code', null]]);
    clock.advance({ minutes: 31 * 24 * 60 });
    expect(expectOk(await new ListOwnMcpGrants(grants, clock).execute({ actor: actorOf(ADA) }))).toEqual([]);
  });

  // ADR-0131 §5, ADR-0103 §7: a leaked personal access token cannot give another AI access, nor take one away; that is done from the panel.
  describe('for a request that came through a personal access token', () => {
    const byToken: AgentActorRef = { ...actorOf(ADA), credential: 'PERSONAL_ACCESS_TOKEN' };

    it('refuses to list the connected AIs of the agent', async () => {
      await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
      expectErr(await new ListOwnMcpGrants(grants, clock).execute({ actor: byToken }), PersonalAccessTokenNotAllowedError);
    });

    it('refuses to revoke a grant of its own agent, and the grant stays live', async () => {
      const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
      grants.outbox.length = 0;
      expectErr(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: byToken, grantId: grant.id }), PersonalAccessTokenNotAllowedError);
      expect((await grants.findById(grant.id)).unwrap().isLive(clock.now())).toBe(true);
      expect(grants.outbox).toEqual([]);
    });
  });

  it('revokes the agent\'s own grant at once, with its event, so its refresh tokens die with it', async () => {
    const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
    grants.outbox.length = 0;
    expectOk(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId: grant.id.toUpperCase() }));
    const stored = (await grants.findById(grant.id)).unwrap();
    expect([stored.toSnapshot().revokedReason, stored.verdictFor(hash(1), clock.now())]).toEqual(['REVOKED_BY_AGENT', 'REVOKED']);
    expect(grants.outbox.map((event) => [event.type, event.payload])).toEqual([['mcp.grant-revoked', { grantId: grant.id, agentId: ADA, client: 'claude', reason: 'REVOKED_BY_AGENT' }]]);
  });

  it.each([
    ['another agent\'s grant', async () => (await issue(BOB, CLAUDE_WEB_CLIENT_ID, 2)).id],
    ['a grant that does not exist', () => Promise.resolve('00000000-0000-7000-8000-00000000dead')],
    ['a value that is not an id', () => Promise.resolve('not-an-id')],
    ['an already revoked grant', async () => {
      const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 3);
      expectOk(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId: grant.id }));
      return grant.id;
    }],
    ['an expired grant that was never revoked', async () => {
      const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 4);
      clock.advance({ minutes: 31 * 24 * 60 });
      return grant.id;
    }],
  ])('answers %s as not found and changes nothing', async (_, grantIdOf) => {
    const grantId = await grantIdOf();
    const before = grants.snapshots();
    expectErr(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId }), McpGrantNotFoundError);
    expect(grants.snapshots()).toEqual(before);
  });

  it('revokes a grant a refresh rotated meanwhile: a lost race is read again', async () => {
    const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
    const save = grants.save.bind(grants);
    let raced = false;
    vi.spyOn(grants, 'save').mockImplementation(async (candidate) => {
      if (!raced) {
        raced = true;
        const rotated = (await grants.findById(grant.id)).unwrap();
        expectOk(rotated.rotate(hash(1), hash(5), ctx()));
        expectOk(await save(rotated));
      }
      return save(candidate);
    });
    expectOk(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId: grant.id }));
    expect((await grants.findById(grant.id)).unwrap().toSnapshot().revokedReason).toBe('REVOKED_BY_AGENT');
  });

  it('gives up after three lost races in a row with the conflict, so asking again revokes it', async () => {
    const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
    const before = grants.snapshots();
    let saves = 0;
    vi.spyOn(grants, 'save').mockImplementation(() => {
      saves += 1;
      return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    });
    expectErr(await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId: grant.id }), ConcurrencyError);
    expect([saves, grants.snapshots()]).toEqual([3, before]);
  });

  it('returns a save failure that is no lost race at once, without trying again', async () => {
    const grant = await issue(ADA, CLAUDE_WEB_CLIENT_ID, 1);
    const failure = new InvalidMcpGrantDataError('agentId');
    let saves = 0;
    vi.spyOn(grants, 'save').mockImplementation(() => {
      saves += 1;
      return Promise.resolve(Err(failure as unknown as ConcurrencyError)); // the port promises a conflict only; the use case must not loop on anything else
    });
    const result = await new RevokeOwnMcpGrant(grants, contexts).execute({ actor: actorOf(ADA), grantId: grant.id });
    expect([result.isErr() && result.unwrapErr(), saves]).toEqual([failure, 1]);
  });
});
