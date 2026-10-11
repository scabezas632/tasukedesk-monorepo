import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClientKeyFactory } from '../../../../test/fakes/fake-client-key-factory.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CLIENT_KEY_PUBLISH_GRACE_SECONDS } from '../../domain/oidc-settings.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import { ClientKeyInUseError, ClientKeyLimitReachedError, ClientKeyNotFoundError, IdentityProviderNotFoundError, InvalidIdentityProviderDataError } from '../../domain/identity-provider.errors.js';
import { InsufficientRoleError } from '../../domain/identity.errors.js';
import { GetIdentityProviderClientJwks, GetIdentityProviderClientKeyCertificate, RemoveIdentityProviderClientKey, RotateIdentityProviderClientKey } from '../client-key-administration.js';
import { CreateIdentityProvider } from '../create-identity-provider.js';
import type { CreateIdentityProviderCommand } from '../create-identity-provider.js';
import { IdentityProviderAdministrationPolicy } from '../identity-provider-administration.policy.js';
import { UpdateIdentityProvider } from '../update-identity-provider.js';
import { ListIdentityProviders } from '../list-identity-providers.js';

const ISSUER = 'https://login.acme.example.com';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const notAdmin: ActorRef = { ...admin, tenantAdmin: false };

describe('the client keys of private_key_jwt (ADR-0046 §3, RFC 7523)', () => {
  let providers: InMemoryAgentIdentityProviderRepository;
  let create: CreateIdentityProvider;
  let update: UpdateIdentityProvider;
  let rotate: RotateIdentityProviderClientKey;
  let remove: RemoveIdentityProviderClientKey;
  let jwks: GetIdentityProviderClientJwks;
  let certificate: GetIdentityProviderClientKeyCertificate;
  let list: ListIdentityProviders;
  let clock: FakeClock;

  const build = (keysAvailable = true): void => {
    providers = new InMemoryAgentIdentityProviderRepository();
    clock = new FakeClock(TTL_SAFE_EPOCH);
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const [policy, uow] = [new IdentityProviderAdministrationPolicy(), new InMemoryUnitOfWork()];
    const clientKeys = new FakeClientKeyFactory(keysAvailable);
    const ports = { sealer: new FakeSecretSealer(), discovery: new FakeProviderDiscovery(), clientKeys, clock };
    create = new CreateIdentityProvider(providers, new InMemoryAgentRepository(), policy, uow, contexts, ports);
    update = new UpdateIdentityProvider(providers, policy, uow, contexts, ports);
    rotate = new RotateIdentityProviderClientKey(providers, policy, uow, contexts, clientKeys, clock);
    remove = new RemoveIdentityProviderClientKey(providers, policy, uow, contexts);
    jwks = new GetIdentityProviderClientJwks(providers);
    certificate = new GetIdentityProviderClientKeyCertificate(providers, policy);
    list = new ListIdentityProviders(providers, policy, clock);
  };
  beforeEach(() => build());

  const pkj = (overrides: Partial<CreateIdentityProviderCommand> = {}): CreateIdentityProviderCommand => ({
    actor: admin, kind: 'OIDC', slug: 'acme-okta', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', clientAuthMethod: 'private_key_jwt', redirectUris: ['https://acme.desk.example.com/cb'], ...overrides,
  });
  const keysOf = async (id: string): Promise<string[]> => {
    const credentials = (await providers.findById(id)).unwrap().oidc()?.credentials;
    return credentials?.method === 'private_key_jwt' ? credentials.keys.map((key) => key.kid) : [];
  };

  it('creates a private_key_jwt provider with a key Tasuke generated for it (its private half sealed for that provider) and publishes its public half', async () => {
    const { providerId } = expectOk(await create.execute(pkj()));
    const settings = (await providers.findById(providerId)).unwrap().oidc();
    expect(settings?.credentials).toEqual({ method: 'private_key_jwt', keys: [expect.objectContaining({ kid: 'key-1', privateKey: `sealed(${TEST_TENANT_ID}:acme-okta:key-1)`, createdAt: TTL_SAFE_EPOCH })] });
    expect(expectOk(await jwks.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-okta' }))).toEqual({ keys: [{ kty: 'RSA', n: 'n-1', e: 'AQAB', kid: 'key-1', alg: 'RS256', use: 'sig', x5c: [Buffer.from('cert-1').toString('base64')] }] });
  });

  // F64: the panel shows when each key starts signing and which one signs now, so an administrator knows when the old key can be removed.
  it('lists each key with when it starts signing and whether it signs now', async () => {
    expectOk(await create.execute(pkj()));
    clock.advance({ seconds: 3600 });
    const rotatedAt = clock.now();
    expectOk(await rotate.execute({ actor: admin, providerId: (await providers.findBySlug('acme-okta')).unwrap().id }));
    const keysListed = async () => expectOk(await list.execute({ actor: admin }))[0]?.oidc?.clientKeys?.map(({ kid, signsFrom, signing }) => ({ kid, signsFrom, signing }));
    expect(await keysListed()).toEqual([
      { kid: 'key-2', signsFrom: new Date(rotatedAt.getTime() + CLIENT_KEY_PUBLISH_GRACE_SECONDS * 1000), signing: false },
      { kid: 'key-1', signsFrom: TTL_SAFE_EPOCH, signing: true },
    ]);
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
    expect((await keysListed())?.map(({ signing }) => signing)).toEqual([true, false]);
  });

  it('refuses a client secret with private_key_jwt, and private_key_jwt on Google', async () => {
    expect(expectErr(await create.execute(pkj({ clientSecret: 's' })), InvalidIdentityProviderDataError).field).toBe('clientSecret');
    expect(expectErr(await create.execute(pkj({ kind: 'GOOGLE_WORKSPACE', issuer: undefined, allowedDomains: ['acme.example.com'] })), InvalidIdentityProviderDataError).field).toBe('clientAuthMethod');
  });

  it('refuses private_key_jwt without a master key: the private key could not be kept', async () => {
    build(false);
    expectErr(await create.execute(pkj()), SecretSealingNotConfiguredError);
  });

  it('keeps the keys when the settings are replaced, and generates the first one when a secret provider moves to private_key_jwt', async () => {
    const { providerId } = expectOk(await create.execute(pkj()));
    expectOk(await update.execute({ actor: admin, providerId, displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', redirectUris: ['https://acme.desk.example.com/cb'] }));
    expect(await keysOf(providerId)).toEqual(['key-1']);
    const { providerId: other } = expectOk(await create.execute(pkj({ slug: 'acme-two', issuer: 'https://login.two.example.com', clientAuthMethod: 'client_secret_basic', clientSecret: 's' })));
    expectOk(await update.execute({ actor: admin, providerId: other, displayName: 'Two', issuer: 'https://login.two.example.com', clientId: 'tasuke', clientAuthMethod: 'private_key_jwt', redirectUris: ['https://acme.desk.example.com/cb'] }));
    expect(await keysOf(other)).toEqual(['key-2']);
  });

  it('rotates: the new key is published at once and signs after its grace (F50), the old one stays published until removed; the signing key cannot be removed', async () => {
    const { providerId } = expectOk(await create.execute(pkj()));
    expect(expectOk(await rotate.execute({ actor: admin, providerId }))).toEqual({ kid: 'key-2' });
    expect(await keysOf(providerId)).toEqual(['key-2', 'key-1']);
    expect(expectOk(await jwks.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-okta' })).keys.map((key) => key['kid'])).toEqual(['key-2', 'key-1']);
    expectErr(await remove.execute({ actor: admin, providerId, kid: 'key-1' }), ClientKeyInUseError); // still signing: the new key is in its grace
    clock.advance({ seconds: CLIENT_KEY_PUBLISH_GRACE_SECONDS });
    expectErr(await remove.execute({ actor: admin, providerId, kid: 'key-2' }), ClientKeyInUseError);
    expectOk(await remove.execute({ actor: admin, providerId, kid: 'key-1' }));
    expect(await keysOf(providerId)).toEqual(['key-2']);
    expectErr(await remove.execute({ actor: admin, providerId, kid: 'key-1' }), ClientKeyNotFoundError);
  });

  it('publishes at most three keys at once', async () => {
    const { providerId } = expectOk(await create.execute(pkj()));
    expectOk(await rotate.execute({ actor: admin, providerId }));
    expectOk(await rotate.execute({ actor: admin, providerId }));
    expectErr(await rotate.execute({ actor: admin, providerId }), ClientKeyLimitReachedError);
  });

  it('refuses a rotation of a provider that does not use private_key_jwt, and an unknown provider', async () => {
    const { providerId } = expectOk(await create.execute(pkj({ clientAuthMethod: 'client_secret_post', clientSecret: 's' })));
    expect(expectErr(await rotate.execute({ actor: admin, providerId }), InvalidIdentityProviderDataError).field).toBe('clientAuthMethod');
    expectErr(await rotate.execute({ actor: admin, providerId: '00000000-0000-7000-8000-0000000000ff' }), IdentityProviderNotFoundError);
    expectErr(await jwks.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-okta' }), IdentityProviderNotFoundError);
  });

  it('is the tenant admin\'s only', async () => {
    const { providerId } = expectOk(await create.execute(pkj()));
    expectErr(await rotate.execute({ actor: notAdmin, providerId }), InsufficientRoleError);
    expectErr(await remove.execute({ actor: notAdmin, providerId, kid: 'key-1' }), InsufficientRoleError);
  });

  // F39: Entra ID takes an uploaded certificate for private_key_jwt. Each client key is certified by itself; a TENANT_ADMIN downloads it.
  describe('the certificate of a client key (F39)', () => {
    it('hands a TENANT_ADMIN the certificate of a published key, named by the provider and the key', async () => {
      const { providerId } = expectOk(await create.execute(pkj()));
      expect(expectOk(await certificate.execute({ actor: admin, providerId, kid: 'key-1' }))).toEqual({
        slug: 'acme-okta', kid: 'key-1', der: Buffer.from('cert-1').toString('base64'), notAfter: new Date(TTL_SAFE_EPOCH.getTime() + 730 * 86_400_000),
      });
    });

    it('refuses anybody but a TENANT_ADMIN, before reading anything', async () => {
      const { providerId } = expectOk(await create.execute(pkj()));
      expectErr(await certificate.execute({ actor: notAdmin, providerId, kid: 'key-1' }), InsufficientRoleError);
    });

    it('answers "not found" for a key that is not published, a provider with a client secret and a key made before certificates', async () => {
      const { providerId } = expectOk(await create.execute(pkj()));
      expectErr(await certificate.execute({ actor: admin, providerId, kid: 'key-9' }), ClientKeyNotFoundError);
      const secret = expectOk(await create.execute(pkj({ slug: 'acme-entra', issuer: 'https://login.other.example.com', clientAuthMethod: 'client_secret_basic', clientSecret: 's' })));
      expectErr(await certificate.execute({ actor: admin, providerId: secret.providerId, kid: 'key-1' }), ClientKeyNotFoundError);
      const provider = (await providers.findById(providerId)).unwrap();
      const settings = provider.oidc();
      if (settings?.credentials.method !== 'private_key_jwt') throw new Error('expected private_key_jwt');
      const [key] = settings.credentials.keys;
      if (key === undefined) throw new Error('expected a key');
      const legacy = { kid: key.kid, publicJwk: key.publicJwk, privateKey: key.privateKey, createdAt: key.createdAt, signsFrom: key.signsFrom }; // made before certificates
      expectOk(await providers.save(AgentIdentityProvider.fromSnapshot({ ...provider.toSnapshot(), settings: { ...settings, credentials: { method: 'private_key_jwt', keys: [legacy] } } })));
      expectErr(await certificate.execute({ actor: admin, providerId, kid: 'key-1' }), ClientKeyNotFoundError);
      expect(expectOk(await jwks.execute({ tenantId: TEST_TENANT_ID, provider: 'acme-okta' })).keys[0]).not.toHaveProperty('x5c');
    });

    it('answers "not found" for a provider that does not exist', async () => {
      expectErr(await certificate.execute({ actor: admin, providerId: '00000000-0000-7000-8000-000000000999', kid: 'key-1' }), IdentityProviderNotFoundError);
    });
  });

  // F49: the public key set is read in the organization the URL named, passed explicitly; one that is not the organization of the work in progress fails closed.
  it('reads the key set only in the organization it is given, failing closed for any other', async () => {
    expectOk(await create.execute(pkj()));
    await expect(jwks.execute({ tenantId: OTHER_TENANT_ID, provider: 'acme-okta' })).rejects.toThrow(/another tenant than the work in progress/);
  });
});
