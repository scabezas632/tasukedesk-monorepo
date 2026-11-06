import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemorySetupCodeStore } from '../../../../test/in-memory/in-memory-setup-code.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { Agent } from '../../domain/agent.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { OidcSettings } from '../../domain/agent-identity-provider.js';
import type { AdmittedAgent } from '../admit-agent-identity.js';
import type { AgentOfIdentity } from '../complete-oidc-sign-in.js';
import { ClaimInstallation, claimingAgentOf, InstallationSetupStatus, OfferInstallationSetupCode, SETUP_CODE_TTL_SECONDS, SetupCodeCheck } from '../installation-setup.js';
import type { IdTokenClaims } from '../ports/oidc-sign-in.js';
import type { SetupCodeSecrets } from '../ports/setup-codes.js';

const ISSUER = 'https://login.acme.example.com';
const CODES = ['0123456789ABCDEFGHJKMNPQRSTVWX', 'ZZZZZYYYYYXXXXXWWWWWVVVVVTTTTT'];

/** Deterministic codes, the real digest. */
class FakeSetupCodeSecrets implements SetupCodeSecrets {
  private next = 0;
  generate(): string {
    return CODES[this.next++ % CODES.length] ?? '';
  }
  digestOf(code: string): string {
    return createHash('sha256').update(code, 'utf8').digest('hex');
  }
}

/**
 * ADR-0052 §4: the first administrator of a self-hosted installation is claimed with a one-time code the API writes to its log at boot, by a person who then signs in with a
 * provider of the code flow. Roles come from Tasuke (golden rule 9): from the code and from there being no administrator yet, never from a claim of the token.
 */
describe('the setup code of a self-hosted installation (ADR-0052)', () => {
  let clock: FakeClock;
  let agents: InMemoryAgentRepository;
  let codes: InMemorySetupCodeStore;
  let secrets: FakeSetupCodeSecrets;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;
  let fallbackCalls: number;
  let agentOf: AgentOfIdentity;

  beforeEach(() => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    agents = new InMemoryAgentRepository();
    codes = new InMemorySetupCodeStore();
    secrets = new FakeSetupCodeSecrets();
    logger = new FakeAppLogger();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    fallbackCalls = 0;
    const fallback: AgentOfIdentity = () => {
      fallbackCalls++;
      return Promise.resolve(null);
    };
    agentOf = claimingAgentOf(new ClaimInstallation(agents, agents, codes, new InMemoryUnitOfWork(), contexts, clock, logger), fallback);
  });

  const offer = () => new OfferInstallationSetupCode(agents, codes, secrets, clock, logger).execute(TEST_TENANT_ID);
  const hashOf = (code: string): string => secrets.digestOf(code);
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const anAdmin = async (): Promise<void> => {
    expectOk(await agents.save(expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, ctx()))));
  };
  const provider = (): AgentIdentityProvider =>
    expectOk(AgentIdentityProvider.createOidc({
      kind: 'GOOGLE_WORKSPACE', slug: 'google', displayName: 'Google', issuer: 'https://accounts.google.com', clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
      redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: ['acme.example.com'], jit: { enabled: false, allowedDomains: [] },
      endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` },
    }, ctx()));
  const claims = (overrides: Partial<IdTokenClaims> = {}): IdTokenClaims => ({
    subject: 'subject-of-ada', nonce: 'n', email: 'ada@acme.example.com', emailVerified: true, hostedDomain: 'acme.example.com', name: 'Ada Lovelace', picture: undefined, ...overrides,
  });
  const signIn = async (setupCodeHash: string | undefined, with_: IdTokenClaims = claims()): Promise<AdmittedAgent | null> => {
    const of = provider();
    return agentOf({ provider: of, settings: of.oidc() as OidcSettings, claims: with_, tenantId: TEST_TENANT_ID, ...(setupCodeHash === undefined ? {} : { setupCodeHash }) });
  };

  describe('offering a code at boot', () => {
    it('keeps only the digest of a fresh code that expires in 24 hours, and writes the code to the log once, at WARN', async () => {
      expect(await offer()).toBe('OFFERED');
      expect(codes.entries).toEqual([{ hash: hashOf(CODES[0] ?? ''), tenantId: TEST_TENANT_ID, createdAt: clock.now(), expiresAt: new Date(clock.now().getTime() + SETUP_CODE_TTL_SECONDS * 1000) }]);
      expect(logger.warnings).toEqual([
        { event: 'installation_setup_code', fields: { setupCode: '01234-56789-ABCDE-FGHJK-MNPQR-STVWX', expiresAt: new Date(clock.now().getTime() + 86_400_000).toISOString(), next: 'open <PUBLIC_URL>/setup and enter this code, then sign in' } },
      ]);
      expect(JSON.stringify(codes.entries)).not.toContain('0123456789');
    });

    it('adds another valid code at every boot while nobody claimed the installation', async () => {
      await offer();
      await offer();
      expect(codes.entries).toHaveLength(2);
      expect(await codes.isValid(hashOf(CODES[0] ?? ''), TEST_TENANT_ID, clock.now())).toBe(true);
      expect(await codes.isValid(hashOf(CODES[1] ?? ''), TEST_TENANT_ID, clock.now())).toBe(true);
    });

    it('offers nothing, and forgets the codes left, once the organization has an administrator', async () => {
      await offer();
      await anAdmin();
      logger.warnings.length = 0;
      expect(await offer()).toBe('CLAIMED');
      expect(codes.entries).toEqual([]);
      expect(logger.warnings).toEqual([]);
    });
  });

  describe('the status the panel asks for', () => {
    it('is UNCLAIMED without an active administrator and CLAIMED with one', async () => {
      const status = new InstallationSetupStatus(agents);
      expect(await status.execute()).toBe('UNCLAIMED');
      await anAdmin();
      expect(await status.execute()).toBe('CLAIMED');
    });
  });

  describe('checking a typed code at the start of a sign-in', () => {
    const check = () => new SetupCodeCheck(codes, secrets, clock);

    it('answers the digest of a valid code, however it was typed', async () => {
      await offer();
      expect(await check().validHashOf(' 01234-56789-abcde-fghjk-mnpqr-stvwx ', TEST_TENANT_ID)).toBe(hashOf(CODES[0] ?? ''));
    });

    it.each([
      ['a code nobody was given', 'ZZZZZYYYYYXXXXXWWWWWVVVVVTTTTT'],
      ['something that is not a code', 'hello'],
    ])('answers nothing for %s', async (_, typed) => {
      await offer();
      expect(await check().validHashOf(typed, TEST_TENANT_ID)).toBeUndefined();
    });

    it('answers nothing for an expired code or a code of another organization', async () => {
      await offer();
      expect(await check().validHashOf(CODES[0] ?? '', OTHER_TENANT_ID)).toBeUndefined();
      clock.advance({ seconds: SETUP_CODE_TTL_SECONDS });
      expect(await check().validHashOf(CODES[0] ?? '', TEST_TENANT_ID)).toBeUndefined();
    });
  });

  describe('claiming the installation when the sign-in comes back', () => {
    it('makes the person who signed in the administrator of the organization, linked to the identity, recorded by the system, and burns every code', async () => {
      await offer();
      await offer();
      const admitted = await signIn(hashOf(CODES[1] ?? ''));
      expect(admitted).toEqual(expect.objectContaining({ tenantAdmin: true, memberships: [], provider: 'google', subject: 'subject-of-ada' }));
      expect(agents.snapshots()).toEqual([expect.objectContaining({ id: admitted?.agentId, displayName: 'Ada Lovelace', email: 'ada@acme.example.com', active: true, tenantAdmin: true, identities: [{ provider: 'google', subject: 'subject-of-ada' }] })]);
      expect(agents.outbox.map((event) => [event.type, event.actor])).toEqual([
        ['identity.agent-registered', { type: 'SYSTEM', id: 'installation-setup' }],
        ['identity.identity-linked', { type: 'SYSTEM', id: 'installation-setup' }],
      ]);
      expect(codes.entries).toEqual([]);
      expect(logger.infos).toContainEqual({ event: 'installation_claimed', fields: { agentId: admitted?.agentId ?? '', provider: 'google' } });
      expect(JSON.stringify(logger.lines())).not.toMatch(/ada@|subject-of-ada|Lovelace/);
    });

    it('keeps no e-mail the provider did not verify', async () => {
      await offer();
      await signIn(hashOf(CODES[0] ?? ''), claims({ emailVerified: false }));
      expect(agents.snapshots()[0]?.email).toBeNull();
    });

    it('refuses claims no agent can hold without burning the code', async () => {
      await offer();
      expect(await signIn(hashOf(CODES[0] ?? ''), claims({ email: 'not an address' }))).toBeNull();
      expect(codes.entries).toHaveLength(1);
      expect(logger.warnings.map((line) => line.fields)).toContainEqual({ outcome: 'INVALID_CLAIMS', provider: 'google' });
    });

    it('says a claim lost to a concurrent one as such, not as a taken identity', async () => {
      class LosingRepository extends InMemoryAgentRepository {
        override save(): ReturnType<InMemoryAgentRepository['save']> {
          return Promise.resolve(Err(new ConcurrencyError('Agent', 'x')));
        }
      }
      const losing = new LosingRepository();
      const lost = claimingAgentOf(new ClaimInstallation(losing, losing, codes, new InMemoryUnitOfWork(), contexts, clock, logger), () => Promise.resolve(null));
      await offer();
      const of = provider();
      expect(await lost({ provider: of, settings: of.oidc() as OidcSettings, claims: claims(), tenantId: TEST_TENANT_ID, setupCodeHash: hashOf(CODES[0] ?? '') })).toBeNull();
      expect(logger.warnings.map((line) => line.fields)).toContainEqual({ outcome: 'CONCURRENT_CLAIM', provider: 'google' });
    });

    it('refuses the same code a second time: it was burned', async () => {
      await offer();
      const hash = hashOf(CODES[0] ?? '');
      expect(await signIn(hash)).not.toBeNull();
      expect(await signIn(hash, claims({ subject: 'subject-of-eve' }))).toBeNull();
      expect(agents.snapshots()).toHaveLength(1);
    });

    it('refuses a claim once the organization has an administrator, and keeps the code', async () => {
      await offer();
      await anAdmin();
      expect(await signIn(hashOf(CODES[0] ?? ''))).toBeNull();
      expect(agents.snapshots()).toHaveLength(1);
      expect(codes.entries).toHaveLength(1);
      expect(logger.warnings.map((line) => line.fields)).toContainEqual({ outcome: 'ALREADY_CLAIMED', provider: 'google' });
    });

    it('refuses an expired code', async () => {
      await offer();
      clock.advance({ seconds: SETUP_CODE_TTL_SECONDS + 1 });
      expect(await signIn(hashOf(CODES[0] ?? ''))).toBeNull();
      expect(agents.snapshots()).toEqual([]);
    });

    it('makes an active agent that already holds the identity the administrator', async () => {
      const existing = expectOk(Agent.provision({ displayName: 'Ada', identity: { provider: 'google', subject: 'subject-of-ada' } }, ctx()));
      expectOk(await agents.save(existing));
      agents.outbox.length = 0;
      await offer();
      const admitted = await signIn(hashOf(CODES[0] ?? ''));
      expect(admitted).toEqual(expect.objectContaining({ agentId: existing.id, tenantAdmin: true }));
      expect(agents.outbox.map((event) => [event.type, event.actor])).toEqual([['identity.platform-admin-granted', { type: 'SYSTEM', id: 'installation-setup' }]]);
      expect(codes.entries).toEqual([]);
    });

    it('never revives a deactivated agent that holds the identity: the claim is refused', async () => {
      const existing = expectOk(Agent.provision({ displayName: 'Ada', identity: { provider: 'google', subject: 'subject-of-ada' } }, ctx()));
      existing.deactivate(ctx());
      expectOk(await agents.save(existing));
      await offer();
      expect(await signIn(hashOf(CODES[0] ?? ''))).toBeNull();
      expect(agents.snapshots().filter((agent) => agent.tenantAdmin)).toEqual([]);
    });

    it('leaves a sign-in without a code to the usual way in', async () => {
      await offer();
      expect(await signIn(undefined)).toBeNull();
      expect(fallbackCalls).toBe(1);
      expect(agents.snapshots()).toEqual([]);
    });
  });
});
