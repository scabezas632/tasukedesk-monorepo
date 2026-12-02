import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryPersonalAccessTokenReader } from '../../../../test/in-memory/in-memory-personal-access-token.reader.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { InvalidPersonalAccessTokenDataError, PersonalAccessTokenLimitReachedError, PersonalAccessTokenNotAllowedError, PersonalAccessTokenNotFoundError, PersonalAccessTokensDisabledError } from '../../domain/personal-access-token.errors.js';
import { InsufficientRoleError } from '../../domain/identity.errors.js';
import { PersonalAccessToken } from '../../domain/personal-access-token.js';
import { CryptoPersonalAccessTokenSecrets } from '../../infrastructure/crypto-personal-access-token-secrets.js';
import { CreatePersonalAccessToken } from '../create-personal-access-token.js';
import { ListMyPersonalAccessTokens, ListPersonalAccessTokens } from '../list-personal-access-tokens.js';
import { PersonalAccessTokenPolicy } from '../personal-access-token.policy.js';
import { RevokeMyPersonalAccessToken, RevokePersonalAccessToken } from '../revoke-personal-access-token.js';

const ADA = '00000000-0000-7000-8000-00000000a901';
const GRACE = '00000000-0000-7000-8000-00000000a902';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const NOW = new Date('2026-01-01T00:00:00.000Z'); // where the fake clock stands
const DAY = 86_400_000;

const agentOf = (agentId: string, extra: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [], ...extra });
const ada = agentOf(ADA);
const grace = agentOf(GRACE);
const admin = agentOf(ADMIN, { tenantAdmin: true, memberships: [] });
const productAdmin = agentOf('00000000-0000-7000-8000-00000000ad02', { memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
/** What the guard builds for a token (ADR-0131 §1): the agent, never an administrator, with the marker. */
const adaByToken = agentOf(ADA, { credential: 'PERSONAL_ACCESS_TOKEN' });
const adminByToken = agentOf(ADMIN, { tenantAdmin: true, credential: 'PERSONAL_ACCESS_TOKEN' }); // a marker on an administrator: still refused
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000c1', scopes: ['tickets:read'] };
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, productId: PRODUCT, contactId: '00000000-0000-7000-8000-0000000000c2', companyScope: false };

/** ADR-0131 §3, §4, §5: the use cases of the personal access tokens. */
describe('personal access token use cases', () => {
  let clock: FakeClock;
  let tokens: InMemoryPersonalAccessTokenRepository;
  let enabled: boolean;
  let create: CreatePersonalAccessToken;
  let listMine: ListMyPersonalAccessTokens;
  let revokeMine: RevokeMyPersonalAccessToken;
  let listAll: ListPersonalAccessTokens;
  let revokeAny: RevokePersonalAccessToken;
  const secrets = new CryptoPersonalAccessTokenSecrets();

  beforeEach(() => {
    clock = new FakeClock(NOW);
    tokens = new InMemoryPersonalAccessTokenRepository();
    enabled = true;
    const [uow, contexts, policy, reader] = [new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()), new PersonalAccessTokenPolicy(), new InMemoryPersonalAccessTokenReader(tokens)];
    create = new CreatePersonalAccessToken(tokens, secrets, { isOn: () => Promise.resolve(enabled) }, policy, uow, contexts);
    listMine = new ListMyPersonalAccessTokens(reader, policy);
    revokeMine = new RevokeMyPersonalAccessToken(tokens, policy, uow, contexts);
    listAll = new ListPersonalAccessTokens(reader, policy);
    revokeAny = new RevokePersonalAccessToken(tokens, policy, uow, contexts);
  });

  const created = async (actor: ActorRef, name = 'deploy script', expiresInDays?: number | null) => expectOk(await create.execute({ actor, name, ...(expiresInDays === undefined ? {} : { expiresInDays }) }));
  const stored = async (id: string) => (await tokens.findById(id)).unwrap();
  const eventTypes = (): string[] => tokens.outbox.map((event) => event.type);

  describe('CreatePersonalAccessToken', () => {
    it('creates a token for the agent that asks, valid 90 days when it says nothing, and answers its id and its text once', async () => {
      const result = await created(ada);
      expect(result.token).toMatch(/^tsp_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
      const snapshot = (await stored(result.personalAccessTokenId)).toSnapshot();
      expect(snapshot).toMatchObject({ agentId: ADA, name: 'deploy script', createdAt: NOW, expiresAt: new Date(NOW.getTime() + 90 * DAY), lastUsedAt: null, revokedAt: null });
      expect(result).toMatchObject({ prefix: snapshot.prefix, expiresAt: snapshot.expiresAt });
      // only the hash of the secret is kept, and it is the one the guard will compute from the text
      expect(secrets.parse(result.token)).toEqual({ prefix: snapshot.prefix, secretHash: snapshot.secretHash });
      expect(JSON.stringify(snapshot)).not.toContain(result.token);
    });

    it.each([
      [30, 30 * DAY],
      [90, 90 * DAY],
      [365, 365 * DAY],
    ])('takes %i days as an expiry', async (days, millis) => {
      const result = await created(ada, 'token', days);
      expect((await stored(result.personalAccessTokenId)).toSnapshot().expiresAt).toEqual(new Date(NOW.getTime() + millis));
    });

    it('takes null as no expiry', async () => {
      const result = await created(ada, 'forever', null);
      expect(result.expiresAt).toBeNull();
      expect((await stored(result.personalAccessTokenId)).toSnapshot().expiresAt).toBeNull();
    });

    it('records one event with ids and the expiry, by the agent, and never the name, the text or the hash', async () => {
      const result = await created(ada, 'deploy script', 30);
      expect(tokens.outbox.map((event) => [event.type, event.payload, event.actor])).toEqual([
        ['identity.personal-access-token-created', { personalAccessTokenId: result.personalAccessTokenId, agentId: ADA, expiresAt: new Date(NOW.getTime() + 30 * DAY).toISOString() }, { type: 'AGENT', id: ADA }],
      ]);
      const snapshot = (await stored(result.personalAccessTokenId)).toSnapshot();
      expect(JSON.stringify(tokens.outbox)).not.toMatch(new RegExp(`deploy script|${snapshot.secretHash}|tsp_`));
    });

    it.each([[7], [0], [-30], [30.5], [Number.NaN]])('refuses %s days: only 30, 90, 365 or none', async (days) => {
      expect(expectErr(await create.execute({ actor: ada, name: 'x', expiresInDays: days }), InvalidPersonalAccessTokenDataError).field).toBe('expiresInDays');
      expect(tokens.snapshots()).toEqual([]);
    });

    it.each([['an empty name', '  '], ['a name over 100 characters', 'x'.repeat(101)]])('refuses %s', async (_, name) => {
      expect(expectErr(await create.execute({ actor: ada, name }), InvalidPersonalAccessTokenDataError).field).toBe('name');
      expect(tokens.snapshots()).toEqual([]);
    });

    it('is refused while the organization has not turned the tokens on (off by default), with an error of its own and nothing stored', async () => {
      enabled = false;
      expectErr(await create.execute({ actor: ada, name: 'x' }), PersonalAccessTokensDisabledError);
      expect(tokens.snapshots()).toEqual([]);
      expect(eventTypes()).toEqual([]);
    });

    it('holds at most 10 active tokens per agent: the 11th is refused, and revoked, expired and other agents\' tokens do not count', async () => {
      for (let i = 0; i < 8; i += 1) await created(ada, `token ${String(i)}`);
      const [revoked, expiring] = [await created(ada, 'to revoke'), await created(ada, 'to expire', 30)];
      for (let i = 0; i < 10; i += 1) await created(grace, `grace ${String(i)}`); // another agent holds its own ten
      expectErr(await create.execute({ actor: ada, name: 'eleventh' }), PersonalAccessTokenLimitReachedError);
      expect(tokens.snapshots().filter((token) => token.agentId === ADA)).toHaveLength(10);

      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: revoked.personalAccessTokenId }));
      await created(ada, 'replaces the revoked one');
      expectErr(await create.execute({ actor: ada, name: 'again' }), PersonalAccessTokenLimitReachedError);

      clock.advance({ minutes: 31 * 24 * 60 }); // the 30-day token is over, so it no longer counts
      expect(expiring.expiresAt?.getTime()).toBeLessThan(clock.now().getTime());
      await created(ada, 'after the expiry');
    });

    it('is refused for a request that came through a personal access token: a leaked token cannot make another', async () => {
      expectErr(await create.execute({ actor: adaByToken, name: 'x' }), PersonalAccessTokenNotAllowedError);
      expectErr(await create.execute({ actor: adminByToken, name: 'x' }), PersonalAccessTokenNotAllowedError);
      expect(tokens.snapshots()).toEqual([]);
    });

    it.each([['a service', service], ['a customer', contact]])('is refused for %s, before the switch says anything', async (_, actor) => {
      enabled = false;
      expectErr(await create.execute({ actor, name: 'x' }), InsufficientRoleError);
    });

    it('is open to any active agent with the switch on: an administrator, a product administrator and a plain agent', async () => {
      for (const actor of [admin, productAdmin, ada]) await created(actor);
      expect(tokens.snapshots().map((token) => token.agentId).sort()).toEqual([ADA, ADMIN, '00000000-0000-7000-8000-00000000ad02'].sort());
    });
  });

  describe('ListMyPersonalAccessTokens', () => {
    it('lists the agent\'s own tokens newest first a page at a time, revoked and expired ones included, and nobody else\'s', async () => {
      const [first, second, third] = [await created(ada, 'one', 30), await created(ada, 'two'), await created(ada, 'three')];
      await created(grace, 'hers');
      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: second.personalAccessTokenId }));
      clock.advance({ minutes: 31 * 24 * 60 });

      const page1 = expectOk(await listMine.execute({ actor: ada, limit: 2 }));
      expect(page1.items.map((row) => row.id)).toEqual([third.personalAccessTokenId, second.personalAccessTokenId]);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = expectOk(await listMine.execute({ actor: ada, limit: 2, ...(page1.nextCursor === null ? {} : { cursor: page1.nextCursor }) }));
      expect(page2.items.map((row) => row.id)).toEqual([first.personalAccessTokenId]);
      expect(page2.nextCursor).toBeNull();
      expect(page1.items[1]?.revokedAt).toEqual(NOW);
    });

    it('shows name, prefix, creation, expiry and last use, and never the text or the hash', async () => {
      const result = await created(ada, 'deploy script', 365);
      const snapshot = (await stored(result.personalAccessTokenId)).toSnapshot();
      const { items } = expectOk(await listMine.execute({ actor: ada }));
      expect(items).toEqual([{ id: result.personalAccessTokenId, agentId: ADA, name: 'deploy script', prefix: snapshot.prefix, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 365 * DAY), lastUsedAt: null, revokedAt: null }]);
      expect(JSON.stringify(items)).not.toMatch(new RegExp(`${snapshot.secretHash}|tsp_`));
    });

    it('still works with the switch off, so people can clean up', async () => {
      await created(ada);
      enabled = false;
      expect(expectOk(await listMine.execute({ actor: ada })).items).toHaveLength(1);
    });

    it('refuses a bad limit or cursor, naming the field', async () => {
      expect(expectErr(await listMine.execute({ actor: ada, limit: 0 }), InvalidListQueryError).field).toBe('limit');
      expect(expectErr(await listMine.execute({ actor: ada, cursor: 'nonsense!' }), InvalidListQueryError).field).toBe('cursor');
    });

    it.each([['a token', adaByToken, PersonalAccessTokenNotAllowedError], ['a service', service, InsufficientRoleError], ['a customer', contact, InsufficientRoleError]])('is refused for %s', async (_, actor, error) => {
      expectErr<DomainError>(await listMine.execute({ actor }), error);
    });
  });

  describe('RevokeMyPersonalAccessToken', () => {
    it('revokes the agent\'s own token and records one event by the agent', async () => {
      const result = await created(ada);
      tokens.outbox.length = 0;
      clock.advance({ minutes: 5 });
      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: result.personalAccessTokenId }));
      expect((await stored(result.personalAccessTokenId)).toSnapshot().revokedAt).toEqual(clock.now());
      expect(tokens.outbox.map((event) => [event.type, event.payload, event.actor])).toEqual([
        ['identity.personal-access-token-revoked', { personalAccessTokenId: result.personalAccessTokenId, agentId: ADA }, { type: 'AGENT', id: ADA }],
      ]);
    });

    it('is idempotent: revoking a revoked token writes nothing and keeps its first instant', async () => {
      const result = await created(ada);
      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: result.personalAccessTokenId }));
      const before = (await stored(result.personalAccessTokenId)).toSnapshot();
      tokens.outbox.length = 0;
      clock.advance({ minutes: 5 });
      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: result.personalAccessTokenId }));
      expect((await stored(result.personalAccessTokenId)).toSnapshot()).toEqual(before);
      expect(tokens.outbox).toEqual([]);
    });

    it('answers "not found" for the token of another agent (it does not say it exists), for an unknown id and for text that is not an id', async () => {
      const hers = await created(grace);
      expectErr(await revokeMine.execute({ actor: ada, personalAccessTokenId: hers.personalAccessTokenId }), PersonalAccessTokenNotFoundError);
      expectErr(await revokeMine.execute({ actor: ada, personalAccessTokenId: '00000000-0000-7000-8000-0000000000ff' }), PersonalAccessTokenNotFoundError);
      const error = expectErr(await revokeMine.execute({ actor: ada, personalAccessTokenId: 'not an id <script>' }), PersonalAccessTokenNotFoundError);
      expect(error.message).not.toContain('script');
      expect((await stored(hers.personalAccessTokenId)).isRevoked()).toBe(false);
    });

    it('finds the token by any spelling of its id, and works with the switch off', async () => {
      const result = await created(ada);
      enabled = false;
      expectOk(await revokeMine.execute({ actor: ada, personalAccessTokenId: result.personalAccessTokenId.toUpperCase() }));
      expect((await stored(result.personalAccessTokenId)).isRevoked()).toBe(true);
    });

    it.each([['a token', adaByToken, PersonalAccessTokenNotAllowedError], ['a service', service, InsufficientRoleError]])('is refused for %s', async (_, actor, error) => {
      const result = await created(ada);
      expectErr<DomainError>(await revokeMine.execute({ actor, personalAccessTokenId: result.personalAccessTokenId }), error);
      expect((await stored(result.personalAccessTokenId)).isRevoked()).toBe(false);
    });
  });

  describe('ListPersonalAccessTokens (the administrator of the organization)', () => {
    it('lists the tokens of every agent newest first, a page at a time, and narrows to one agent on request', async () => {
      const [a1, g1, a2] = [await created(ada, 'a1'), await created(grace, 'g1'), await created(ada, 'a2')];
      expect(expectOk(await listAll.execute({ actor: admin })).items.map((row) => row.id)).toEqual([a2.personalAccessTokenId, g1.personalAccessTokenId, a1.personalAccessTokenId]);
      expect(expectOk(await listAll.execute({ actor: admin, agentId: ADA })).items.map((row) => row.id)).toEqual([a2.personalAccessTokenId, a1.personalAccessTokenId]);
      expect(expectOk(await listAll.execute({ actor: admin, agentId: ADA.toUpperCase() })).items).toHaveLength(2);
      const page1 = expectOk(await listAll.execute({ actor: admin, limit: 2 }));
      expect(page1.nextCursor).not.toBeNull();
      expect(expectOk(await listAll.execute({ actor: admin, limit: 2, ...(page1.nextCursor === null ? {} : { cursor: page1.nextCursor }) })).items.map((row) => row.id)).toEqual([a1.personalAccessTokenId]);
    });

    it('answers nothing for an agent filter that is not an id, and never shows a secret', async () => {
      const result = await created(ada);
      expect(expectOk(await listAll.execute({ actor: admin, agentId: 'someone' })).items).toEqual([]);
      const snapshot = (await stored(result.personalAccessTokenId)).toSnapshot();
      expect(JSON.stringify(expectOk(await listAll.execute({ actor: admin })))).not.toMatch(new RegExp(`${snapshot.secretHash}|tsp_`));
    });

    it('is refused for everybody else: a product administrator, an agent, a service, and a token even of an administrator', async () => {
      expectErr(await listAll.execute({ actor: productAdmin }), InsufficientRoleError);
      expectErr(await listAll.execute({ actor: ada }), InsufficientRoleError);
      expectErr(await listAll.execute({ actor: service }), InsufficientRoleError);
      expectErr(await listAll.execute({ actor: adminByToken }), PersonalAccessTokenNotAllowedError);
    });

    it('still works with the switch off', async () => {
      await created(ada);
      enabled = false;
      expect(expectOk(await listAll.execute({ actor: admin })).items).toHaveLength(1);
    });
  });

  describe('RevokePersonalAccessToken (the administrator of the organization)', () => {
    it('revokes the token of any agent, recording the administrator as the actor and the owner in the event', async () => {
      const hers = await created(grace);
      tokens.outbox.length = 0;
      expectOk(await revokeAny.execute({ actor: admin, personalAccessTokenId: hers.personalAccessTokenId }));
      expect((await stored(hers.personalAccessTokenId)).isRevoked()).toBe(true);
      expect(tokens.outbox.map((event) => [event.type, event.payload, event.actor])).toEqual([
        ['identity.personal-access-token-revoked', { personalAccessTokenId: hers.personalAccessTokenId, agentId: GRACE }, { type: 'AGENT', id: ADMIN }],
      ]);
    });

    it('is idempotent and answers "not found" for an unknown id or text that is not an id', async () => {
      const hers = await created(grace);
      expectOk(await revokeAny.execute({ actor: admin, personalAccessTokenId: hers.personalAccessTokenId }));
      tokens.outbox.length = 0;
      expectOk(await revokeAny.execute({ actor: admin, personalAccessTokenId: hers.personalAccessTokenId }));
      expect(tokens.outbox).toEqual([]);
      expectErr(await revokeAny.execute({ actor: admin, personalAccessTokenId: '00000000-0000-7000-8000-0000000000ff' }), PersonalAccessTokenNotFoundError);
      expectErr(await revokeAny.execute({ actor: admin, personalAccessTokenId: 'nope' }), PersonalAccessTokenNotFoundError);
    });

    it('is refused for everybody else, before it says whether the token exists, and for a token even of an administrator', async () => {
      const hers = await created(grace);
      expectErr(await revokeAny.execute({ actor: productAdmin, personalAccessTokenId: hers.personalAccessTokenId }), InsufficientRoleError);
      expectErr(await revokeAny.execute({ actor: ada, personalAccessTokenId: '00000000-0000-7000-8000-0000000000ff' }), InsufficientRoleError);
      expectErr(await revokeAny.execute({ actor: adminByToken, personalAccessTokenId: hers.personalAccessTokenId }), PersonalAccessTokenNotAllowedError);
      expect((await stored(hers.personalAccessTokenId)).isRevoked()).toBe(false);
    });

    it('works with the switch off', async () => {
      const hers = await created(grace);
      enabled = false;
      expectOk(await revokeAny.execute({ actor: admin, personalAccessTokenId: hers.personalAccessTokenId }));
    });
  });

  it('keeps the token of an agent usable only until revoked or expired (isUsableAt)', async () => {
    const result = await created(ada, 'x', 30);
    const token: PersonalAccessToken = await stored(result.personalAccessTokenId);
    expect(token.isUsableAt(NOW)).toBe(true);
    expect(token.isUsableAt(new Date(NOW.getTime() + 30 * DAY))).toBe(false);
  });
});
