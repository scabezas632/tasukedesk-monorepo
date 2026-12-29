import { generateKeyPairSync } from 'node:crypto';
import { problemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTVerifyGetKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../../src/audit/domain/audit-entry.repository.js';
import { JoseCustomerTokenVerifier } from '../../src/contacts/infrastructure/jose-customer-token.verifier.js';
import { CreateApiKey } from '../../src/identity/application/create-api-key.js';
import { GrantProductRole } from '../../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../../src/identity/application/register-agent.js';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import { API_KEY_HEADER } from '../../src/identity/infrastructure/http/api-key.header.js';
import { AddTeamMember } from '../../src/products/application/add-team-member.js';
import { ConfigureCustomerIdentity } from '../../src/products/application/configure-customer-identity.js';
import { ConfigureProductGroupCustomerIdentity, CreateProductGroup } from '../../src/products/application/product-group-administration.js';
import { AddGroupAlias } from '../../src/products/application/product-group-aliases.js';
import { AddProductGroupMember } from '../../src/products/application/product-group-members.js';
import { AddTopic } from '../../src/products/application/add-topic.js';
import { ProductGroupMemberAlreadyExistsError } from '../../src/products/domain/product-group.errors.js';
import { CreateProduct } from '../../src/products/application/create-product.js';
import { CreateTeam } from '../../src/products/application/create-team.js';
import type { InProcessEventDispatcher } from '../../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../../src/shared/infrastructure/messaging/messaging.tokens.js';
import { MONGO_CONNECTION } from '../../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef, ProductRole } from '../../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import { createTestApp } from './app.js';
import { helpDeskOf } from './help-desk.js';
import type { TestApp, TestAppOptions } from './app.js';
import { clearDirectory } from './directory.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';

export const START = TTL_SAFE_EPOCH;
const ISSUER_A = 'https://auth.acme.example.com';
const ISSUER_B = 'https://auth.other.example.org';
const JWKS_A = 'https://keys.acme.example.com/jwks.json';
const JWKS_B = 'https://keys.other.example.org/jwks.json';
/** ADR-0116 §1, §2: the issuer of the n-th product group of a test (unique in the installation); its tokens are signed with product A's key set, so only the issuer tells them apart. */
const groupIssuer = (n: number): string => `https://auth.portal-${n}.example.com`;
export const SECRET_EMAIL = 'jane.canary@acme.example.com';
export const SECRET_NAME = 'Jane Canary';
export const SECRET_BODY = 'Canary body: my card ends in 4242 and you can call +56 9 8765 4321';
export const SECRET_NOTE = 'Canary internal note: possible duplicated charge';
export const SECRET_EXTERNAL = 'canary-order-17';
/** Another customer of product A: not the contact the tickets of these tests belong to. */
export const JOHN = { sub: 'user-8', email: 'john.canary@acme.example.com', name: 'John Canary' };
export const UNKNOWN = '00000000-0000-7000-8000-0000000000ee';
export const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
export const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

export type Headers = Record<string, string>;

interface TestKey {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly jwk: JWK;
}
async function makeKey(kid: string): Promise<TestKey> {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' } };
}

/**
 * The world of the ticketing e2e tests, rebuilt for every test: two products with their customer identity (and a third without a
 * help desk), the help desk and a specialist team of A, five agents (a member of the help desk, a specialist, a supervisor in no team,
 * a platform admin without a membership, an agent of B) and API keys. Call it inside a `describe`: it registers the hooks.
 */
export function ticketingWorld(options: Pick<TestAppOptions, 'tenancy' | 'scheduler' | 'articleVideos' | 'captionGenerator' | 'customerUploads' | 'malwareScanner' | 'gmail' | 'secretSealing' | 'openEscalations' | 'slack' | 'imports' | 'zendeskFetch' | 'providerPictureFetcher' | 'mcpSlackRateLimiter' | 'monitoringSignalRateLimiter' | 'apiPublicUrl' | 'customerPublicUrl'> = {}) {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let connection: Connection;
  let dispatcher: InProcessEventDispatcher;
  /** While true, the key sets of the products cannot be fetched (a timeout): the customers of every product get a 503 instead of being authenticated. */
  let keysDown = false;
  let audit: AuditEntryRepository;
  let keyA: TestKey;
  let keyB: TestKey;
  const data = {
    productA: '', productB: '', productEmpty: '', helpDeskA: '',
    serviceKeyA: '', readOnlyKeyA: '', serviceKeyB: '',
    ada: '', grace: '', sam: '', root: '', bob: '',
  };
  const tokens = new Map<string, string>();

  const nowSeconds = (): number => Math.floor(clock.now().getTime() / 1000);
  const groupIssuers = new Map<string, string>();
  const customerToken = (claims: Record<string, unknown>, key: TestKey, issuer: string): Promise<string> =>
    new SignJWT({ iss: issuer, aud: 'tasuke-contact', sub: 'user-7', email: SECRET_EMAIL, name: SECRET_NAME, iat: nowSeconds(), exp: nowSeconds() + 300, ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: key.kid })
      .sign(key.privateKey);

  const createAgent = async (name: string, productId: string | null, role: ProductRole | null, teamId?: string): Promise<string> => {
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: name }));
    if (productId !== null && role !== null) expectOk(await testApp.get(GrantProductRole).execute({ actor: admin, agentId, productId, role }));
    if (productId !== null && teamId !== undefined) expectOk(await testApp.get(AddTeamMember).execute({ actor: adminOf(productId), teamId, agentId }));
    tokens.set(agentId, (await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken);
    return agentId;
  };

  beforeAll(async () => {
    clock = new FakeClock(START);
    [keyA, keyB] = await Promise.all([makeKey('a1'), makeKey('b1')]);
    const keySets: Record<string, JWTVerifyGetKey> = { [JWKS_A]: createLocalJWKSet({ keys: [keyA.jwk] }), [JWKS_B]: createLocalJWKSet({ keys: [keyB.jwk] }) };
    testApp = await createTestApp({
      ...options,
      clock,
      ids: new FakeIdGenerator(),
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      customerTokenVerifier: new JoseCustomerTokenVerifier(clock, (uri) => (...args) => (keysDown ? Promise.reject(new errors.JWKSTimeout()) : (keySets[uri] as JWTVerifyGetKey)(...args))),
    });
    http = request(testApp.app.getHttpServer());
    connection = testApp.get<Connection>(MONGO_CONNECTION);
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand: deterministic
    audit = testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() }); // a test never starts at the instant the one before left behind
    keysDown = false;
    await Promise.all(
      ['products', 'product_groups', 'teams', 'agents', 'api_keys', 'contacts', 'companies', 'tickets', 'messages', 'counters', 'topic_trees', 'custom_field_catalogs', 'organization_custom_field_catalogs', 'tag_catalogs', 'status_catalogs', 'workflows', 'escalations', 'outbox', 'inbox', 'audit_entries', 'company_sla_policies', 'company_tags'].map((name) =>
        connection.collection(name).deleteMany({}),
      ),
    );
    await clearDirectory(testApp); // the entries of what was just deleted (ADR-0030 §3)
    tokens.clear();
    groupIssuers.clear();
    const create = async (prefix: string, issuer: string, jwksUri: string) => {
      const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: `Product ${prefix}`, prefix, ownerMembership: false, timeZone: 'America/Santiago' })); // the admin is no stored agent
      expectOk(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productId), productId, issuer, jwksUri }));
      return productId;
    };
    data.productA = await create('AAA', ISSUER_A, JWKS_A);
    data.productB = await create('BBB', ISSUER_B, JWKS_B);
    data.productEmpty = await create('CCC', 'https://auth.empty.example.net', 'https://keys.empty.example.net/jwks.json');
    data.helpDeskA = await helpDeskOf(testApp, data.productA); // seeded by CreateProduct (ADR-0030)
    // The empty product has no team at all, so it takes no tickets (ADR-0020): the help desk CreateProduct seeded is taken away.
    await connection.collection('teams').deleteMany({ productId: toBinary(data.productEmpty) });
    const specialistsA = expectOk(await testApp.get(CreateTeam).execute({ actor: adminOf(data.productA), productId: data.productA, name: 'Facturación', level: 2 })).teamId;
    const helpDeskB = await helpDeskOf(testApp, data.productB);
    data.ada = await createAgent('Ada Lovelace', data.productA, 'AGENT', data.helpDeskA);
    data.grace = await createAgent('Grace Hopper', data.productA, 'AGENT', specialistsA);
    data.sam = await createAgent('Sam Supervisor', data.productA, 'SUPERVISOR');
    data.root = await createAgent('Root Admin', null, null);
    data.bob = await createAgent('Bob Builder', data.productB, 'AGENT', helpDeskB);
    const keys = testApp.get(CreateApiKey);
    data.serviceKeyA = expectOk(await keys.execute({ actor: admin, productId: data.productA, label: 'Backend A', scopes: ['tickets:create'] })).key;
    data.readOnlyKeyA = expectOk(await keys.execute({ actor: admin, productId: data.productA, label: 'Reader A', scopes: ['tickets:read'] })).key;
    data.serviceKeyB = expectOk(await keys.execute({ actor: admin, productId: data.productB, label: 'Backend B', scopes: ['tickets:create'] })).key;
  });

  return {
    // `data` is filled in `beforeEach` (new ids every test), so the world hands it out through getters.
    get app() { return testApp; },
    get http() { return http; },
    get clock() { return clock; },
    get dispatcher() { return dispatcher; },
    get audit() { return audit; },
    get connection() { return connection; },
    get productA() { return data.productA; },
    get productB() { return data.productB; },
    get productEmpty() { return data.productEmpty; },
    get helpDeskA() { return data.helpDeskA; },
    get serviceKeyA() { return data.serviceKeyA; },
    get readOnlyKeyA() { return data.readOnlyKeyA; },
    get serviceKeyB() { return data.serviceKeyB; },
    get ada() { return data.ada; },
    get grace() { return data.grace; },
    get sam() { return data.sam; },
    get root() { return data.root; },
    get bob() { return data.bob; },
    keyB: () => keyB,
    /** ADR-0044: the origins whose pages may use the widget of a product (A or B), configured as its administrator would. */
    allowOrigins: async (productId: string, allowedOrigins: string[]): Promise<void> => {
      const [issuer, jwksUri] = productId === data.productA ? [ISSUER_A, JWKS_A] : [ISSUER_B, JWKS_B];
      expectOk(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productId), productId, issuer, jwksUri, allowedOrigins }));
    },
    /** The key sets of the products stop answering until the next test. */
    takeKeysDown: (): void => {
      keysDown = true;
    },
    ISSUER_B,
    /** The headers of a customer of a product: the `product-key` of the widget and the token their product signed. */
    customer: async (claims: Record<string, unknown> = {}, productKey = data.productA, key: 'A' | 'B' = 'A'): Promise<Headers> => ({
      'product-key': productKey,
      Authorization: `Bearer ${await customerToken(claims, key === 'A' ? keyA : keyB, key === 'A' ? ISSUER_A : ISSUER_B)}`,
    }),
    /** ADR-0116 §2: a product group of the organization (no members), its customer identity configured with `allowedOrigins`; answers its id. */
    group: async (allowedOrigins: string[] = []): Promise<string> => {
      const n = groupIssuers.size + 1;
      const { groupId } = expectOk(await testApp.get(CreateProductGroup).execute({ actor: admin, name: `Portal ${n}` }));
      expectOk(await testApp.get(ConfigureProductGroupCustomerIdentity).execute({ actor: admin, groupId, issuer: groupIssuer(n), jwksUri: JWKS_A, allowedOrigins }));
      groupIssuers.set(groupId, groupIssuer(n));
      return groupId;
    },
    /**
     * ADR-0116 §6: `productId` joins the group (if it is not a member yet) and the group offers an alias of a new level-1 topic of it, labelled with the topic's name
     * unless `label` is given; answers the ids of the alias and of the topic.
     */
    groupAlias: async (groupId: string, productId: string, topicName: string, label?: string): Promise<{ aliasId: string; topicId: string }> => {
      const joined = await testApp.get(AddProductGroupMember).execute({ actor: admin, groupId, productId });
      if (joined.isErr() && !(joined.unwrapErr() instanceof ProductGroupMemberAlreadyExistsError)) throw joined.unwrapErr();
      const { topicId } = expectOk(await testApp.get(AddTopic).execute({ actor: adminOf(productId), productId, name: topicName }));
      const { aliasId } = expectOk(await testApp.get(AddGroupAlias).execute({ actor: admin, groupId, productId, topicId, ...(label === undefined ? {} : { label }) }));
      return { aliasId, topicId };
    },
    /** The headers of a customer of a product group's widget: its `group-key` and the token the group signed. */
    groupCustomer: async (groupId: string, claims: Record<string, unknown> = {}): Promise<Headers> => {
      const issuer = groupIssuers.get(groupId);
      if (issuer === undefined) throw new Error(`groupCustomer: ${groupId} is no group of this world (make it with group())`);
      return { 'group-key': groupId, Authorization: `Bearer ${await customerToken(claims, keyA, issuer)}` };
    },
    agent: (agentId: string): Headers => ({ Authorization: `Bearer ${tokens.get(agentId) as string}` }),
    service: (key: string): Headers => ({ [API_KEY_HEADER]: key }),
    as: (req: request.Test, headers: Headers): request.Test => {
      for (const [name, value] of Object.entries(headers)) req.set(name, value);
      return req;
    },
    problem: (res: request.Response) => problemDetailsSchema.parse(res.body),
    count: (collection: string, filter: Record<string, unknown> = {}): Promise<number> => connection.collection(collection).countDocuments(filter),
    stored: (ticketId: string) => connection.collection('tickets').findOne({ _id: toBinary(ticketId) }),
    teamIdsOf: async (agentId: string): Promise<string[]> => {
      const docs = await connection.collection('teams').find({ members: toBinary(agentId) }).toArray();
      return docs.map((doc) => fromBinary(doc['_id'] as never));
    },
  };
}
