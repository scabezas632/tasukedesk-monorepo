import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { isPersonalAccessTokenActor } from '../../../shared/kernel/actor-ref.js';
import { Agent } from '../../domain/agent.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { PersonalAccessToken } from '../../domain/personal-access-token.js';
import { CryptoPersonalAccessTokenSecrets } from '../../infrastructure/crypto-personal-access-token-secrets.js';
import { ActorRefAssembler } from '../actor-ref.assembler.js';
import { LAST_USED_INTERVAL_MS } from '../authenticate-api-key.js';
import { AuthenticatePersonalAccessToken } from '../authenticate-personal-access-token.js';
import { CreatePersonalAccessToken } from '../create-personal-access-token.js';
import { PersonalAccessTokenPolicy } from '../personal-access-token.policy.js';
import { RevokeMyPersonalAccessToken } from '../revoke-personal-access-token.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const DAY = 86_400_000;
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';

/** ADR-0131 §1, §2, §3, §4: a presented token becomes the AGENT actor of its owner, never an administrator, or a single indistinguishable failure. */
describe('AuthenticatePersonalAccessToken', () => {
  let clock: FakeClock;
  let tokens: InMemoryPersonalAccessTokenRepository;
  let agents: InMemoryAgentRepository;
  let enabled: boolean;
  let failures: unknown[];
  let authenticate: AuthenticatePersonalAccessToken;
  let revoke: RevokeMyPersonalAccessToken;
  let create: CreatePersonalAccessToken;
  let contexts: DefaultDomainContextFactory;
  let agent: Agent;
  let token: string;
  let tokenId: string;
  const secrets = new CryptoPersonalAccessTokenSecrets();

  const build = (repository: InMemoryPersonalAccessTokenRepository = tokens) =>
    new AuthenticatePersonalAccessToken(repository, secrets, { isOn: () => Promise.resolve(enabled) }, agents, new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }), clock, (error) => failures.push(error));
  const reasonOf = async (presented: string): Promise<AuthenticationFailureReason> => expectErr(await authenticate.execute(presented, TEST_TENANT_ID), AuthenticationFailedError).reason;

  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  beforeEach(async () => {
    clock = new FakeClock(NOW);
    tokens = new InMemoryPersonalAccessTokenRepository();
    agents = new InMemoryAgentRepository();
    enabled = true;
    failures = [];
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    agent = expectOk(Agent.register({ displayName: 'Ada' }, system()));
    expectOk(await agents.save(agent));
    const policy = new PersonalAccessTokenPolicy();
    const uow = new InMemoryUnitOfWork();
    authenticate = build();
    create = new CreatePersonalAccessToken(tokens, secrets, { isOn: () => Promise.resolve(enabled) }, policy, uow, contexts);
    revoke = new RevokeMyPersonalAccessToken(tokens, policy, uow, contexts);
    const created = expectOk(await create.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: false, memberships: [], teamIds: [] }, name: 'deploy' }));
    token = created.token;
    tokenId = created.personalAccessTokenId;
  });

  it('answers the AGENT actor of the owner, built now from Tasuke, with the token marker', async () => {
    const actor = expectOk(await authenticate.execute(token, OTHER_TENANT_ID));
    expect(actor).toMatchObject({ type: 'AGENT', tenantId: OTHER_TENANT_ID, agentId: agent.id, tenantAdmin: false, credential: 'PERSONAL_ACCESS_TOKEN' });
    expect(isPersonalAccessTokenActor(actor)).toBe(true);
  });

  it('never makes an administrator of a tenant admin agent', async () => {
    const admin = expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, system()));
    expectOk(await agents.save(admin));
    const created = expectOk(await create.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: admin.id, tenantAdmin: false, memberships: [], teamIds: [] }, name: 'root script' }));
    expect(expectOk(await authenticate.execute(created.token, TEST_TENANT_ID)).tenantAdmin).toBe(false);
  });

  it('carries the memberships of the agent as they are now, not as they were when the token was made', async () => {
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const loaded = (await agents.findById(agent.id)).unwrap();
    loaded.grantProductRole(PRODUCT, 'AGENT', system());
    expectOk(await agents.save(loaded));
    expect(expectOk(await authenticate.execute(token, TEST_TENANT_ID)).memberships).toEqual([{ productId: PRODUCT, role: 'AGENT' }]);
  });

  it.each([
    ['a value that is not shaped like a token', 'not-a-token', 'MALFORMED_TOKEN'],
    ['an empty value', '', 'MALFORMED_TOKEN'],
    ['an API key', `tsk_0000000000000001_${'z'.repeat(43)}`, 'MALFORMED_TOKEN'],
    ['a JWT', 'aaa.bbb.ccc', 'MALFORMED_TOKEN'],
  ] as const)('rejects %s without looking anything up', async (_, presented, reason) => {
    expect(await reasonOf(presented)).toBe(reason);
  });

  it('rejects a well-formed token with an unknown prefix, and a known prefix with the wrong secret', async () => {
    expect(await reasonOf(secrets.generate().plaintext)).toBe('UNKNOWN_KEY');
    const [, prefix] = /^tsp_([0-9a-f]{16})_/.exec(token) as RegExpExecArray;
    expect(await reasonOf(`tsp_${prefix}_${'z'.repeat(43)}`)).toBe('BAD_SIGNATURE');
  });

  it('rejects a revoked token', async () => {
    expectOk(await revoke.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: false, memberships: [], teamIds: [] }, personalAccessTokenId: tokenId }));
    expect(await reasonOf(token)).toBe('KEY_REVOKED');
  });

  it('rejects an expired token at its expiry instant, and accepts it one millisecond before', async () => {
    clock.advance({ milliseconds: 90 * DAY - 1 });
    expectOk(await authenticate.execute(token, TEST_TENANT_ID));
    clock.advance({ milliseconds: 1 });
    expect(await reasonOf(token)).toBe('TOKEN_EXPIRED');
  });

  it('accepts a token without expiry long after', async () => {
    const forever = expectOk(await create.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: agent.id, tenantAdmin: false, memberships: [], teamIds: [] }, name: 'forever', expiresInDays: null }));
    clock.advance({ milliseconds: 5_000 * DAY });
    expectOk(await authenticate.execute(forever.token, TEST_TENANT_ID));
  });

  it('rejects every token while the organization switch is off, and accepts them again when it is turned on', async () => {
    enabled = false;
    expect(await reasonOf(token)).toBe('PERSONAL_ACCESS_TOKENS_DISABLED');
    enabled = true;
    expectOk(await authenticate.execute(token, TEST_TENANT_ID));
  });

  it('rejects the token of a deactivated agent, and of an agent that does not exist, the same way', async () => {
    const loaded = (await agents.findById(agent.id)).unwrap();
    loaded.deactivate(system());
    expectOk(await agents.save(loaded));
    expect(await reasonOf(token)).toBe('AGENT_UNAVAILABLE');
    const generated = secrets.generate(); // a token whose agent is not in the store
    expectOk(await tokens.save(PersonalAccessToken.fromSnapshot({ ...(await tokens.findById(tokenId)).unwrap().toSnapshot(), id: '00000000-0000-7000-8000-0000000000f1', agentId: '00000000-0000-7000-8000-0000000000f2', prefix: generated.prefix, secretHash: generated.secretHash, version: 0 })));
    expect(await reasonOf(generated.plaintext)).toBe('AGENT_UNAVAILABLE');
  });

  it('answers the same error type with no content that tells the failures apart', async () => {
    const failuresSeen = [await authenticate.execute('x', TEST_TENANT_ID), await authenticate.execute(secrets.generate().plaintext, TEST_TENANT_ID)];
    for (const failure of failuresSeen) expect(expectErr(failure, AuthenticationFailedError).message).toBe('Authentication failed');
  });

  describe('lastUsedAt, written at most once per minute per token and never on the request path', () => {
    it('records the first use, then skips every request within the interval', async () => {
      for (let i = 0; i < 20; i += 1) expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      expect(tokens.touches).toBe(1);
      expect((await tokens.findById(tokenId)).unwrap().toSnapshot().lastUsedAt).toEqual(NOW);
    });

    it('writes again once the interval has passed', async () => {
      expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      clock.advance({ milliseconds: LAST_USED_INTERVAL_MS - 1 });
      expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      expect(tokens.touches).toBe(1);
      clock.advance({ milliseconds: 1 });
      expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      expect(tokens.touches).toBe(2);
    });

    it('does not write for a stored value that is already recent, as after a restart or on another instance', async () => {
      expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      const restarted = build();
      clock.advance({ seconds: 30 });
      expectOk(await restarted.execute(token, TEST_TENANT_ID));
      expect(tokens.touches).toBe(1);
    });

    it.each([
      ['an unknown token', () => secrets.generate().plaintext],
      ['a wrong secret', () => `tsp_${/^tsp_([0-9a-f]{16})_/.exec(token)?.[1] ?? ''}_${'z'.repeat(43)}`],
    ])('does not write for %s', async (_, presented) => {
      await authenticate.execute(presented(), TEST_TENANT_ID);
      expect(tokens.touches).toBe(0);
    });

    it('does not write while the switch is off', async () => {
      enabled = false;
      await authenticate.execute(token, TEST_TENANT_ID);
      expect(tokens.touches).toBe(0);
    });

    it('never fails the request because of a failing or throwing write', async () => {
      tokens.touchLastUsed = () => Promise.reject(new Error('mongo down'));
      expectOk(await authenticate.execute(token, TEST_TENANT_ID));
      await new Promise((resolve) => setImmediate(resolve));
      expect(failures).toHaveLength(1);
      const throwing = build();
      tokens.touchLastUsed = () => {
        throw new Error('driver misuse');
      };
      clock.advance({ milliseconds: 5 * LAST_USED_INTERVAL_MS });
      expectOk(await throwing.execute(token, TEST_TENANT_ID));
      await new Promise((resolve) => setImmediate(resolve));
      expect(failures).toHaveLength(2);
    });
  });
});
