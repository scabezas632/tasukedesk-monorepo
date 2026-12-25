import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, errors, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey, JWK, JWTVerifyGetKey } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from 'mongoose';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { ContactsModule } from '../src/contacts/contacts.module.js';
import type { ContactRepository } from '../src/contacts/domain/contact.repository.js';
import { CONTACT_REPOSITORY } from '../src/contacts/contacts.tokens.js';
import { ContactAuthGuard, CurrentContact, CurrentCustomerTokenData } from '../src/contacts/infrastructure/http/contact-auth.guard.js';
import type { CustomerTokenData } from '../src/contacts/application/ports/customer-token.verifier.js';
import { JoseCustomerTokenVerifier } from '../src/contacts/infrastructure/jose-customer-token.verifier.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { IdentityModule } from '../src/identity/identity.module.js';
import { AgentAuthGuard, CurrentActor } from '../src/identity/infrastructure/http/agent-auth.guard.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { ConfigureCustomerIdentity } from '../src/products/application/configure-customer-identity.js';
import { ConfigureProductGroupCustomerIdentity, CreateProductGroup } from '../src/products/application/product-group-administration.js';
import { RETRY_AFTER_SECONDS } from '../src/shared/infrastructure/http/problem-details.filter.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { clearDirectory } from './support/directory.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const START = TTL_SAFE_EPOCH;
const ISSUER_A = 'https://auth.acme.example.com';
const ISSUER_B = 'https://auth.other.example.org';
const JWKS_A = 'https://keys.acme.example.com/jwks.json';
const JWKS_B = 'https://keys.other.example.org/jwks.json';
const JWKS_DOWN = 'https://keys.down.example.net/jwks.json';
const SECRET_EMAIL = 'canary-1@example.test';
const SECRET_NAME = 'Canary Person';
const SECRET_USER = 'canary-user-id-7';
const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/** Test-only protected routes: they prove the guards and the decorators; they are not part of the production app. */
@Controller({ path: 'probe', version: '1' })
class ProbeController {
  @Get('contact')
  @UseGuards(ContactAuthGuard)
  customer(@CurrentContact() actor: ActorRef): ActorRef {
    return actor;
  }

  /** ADR-0118 §7, §8: the options and context the token carried, read apart from the actor. */
  @Get('contact-data')
  @UseGuards(ContactAuthGuard)
  customerData(@CurrentContact() actor: ActorRef, @CurrentCustomerTokenData() data: CustomerTokenData): { actor: ActorRef; data: CustomerTokenData } {
    return { actor, data };
  }

  @Get('agent')
  @UseGuards(AgentAuthGuard)
  agent(@CurrentActor() actor: ActorRef): ActorRef {
    return actor;
  }
}

interface TestKey {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly jwk: JWK;
}
async function makeKey(alg: string, kid: string): Promise<TestKey> {
  const { publicKey, privateKey } = await generateKeyPair(alg);
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: 'sig' } };
}

describe('customer authentication through the app (ADR-0023)', () => {
  let testApp: TestApp;
  let clock: FakeClock;
  let http: ReturnType<typeof request>;
  let connection: Connection;
  let contacts: ContactRepository;
  let keyA: TestKey;
  let keyB: TestKey;
  let productA: string;
  let productB: string;
  let productUnconfigured: string;
  let productDown: string;
  const lines: string[] = [];

  const now = (): number => Math.floor(clock.now().getTime() / 1000);
  const customerToken = (overrides: { key?: TestKey; claims?: Record<string, unknown>; alg?: string } = {}): Promise<string> => {
    const key = overrides.key ?? keyA;
    const claims = { iss: ISSUER_A, aud: 'tasuke-contact', sub: SECRET_USER, email: SECRET_EMAIL, name: SECRET_NAME, iat: now(), exp: now() + 300, ...overrides.claims };
    return new SignJWT(claims).setProtectedHeader({ alg: overrides.alg ?? 'ES256', kid: key.kid }).sign(key.privateKey);
  };
  /** `productKey`: the product the widget names; `null` sends no `product-key` header at all. */
  const whoAmI = (token: string | undefined, productKey: string | null = productA) => {
    let req = http.get('/v1/probe/contact');
    if (token !== undefined) req = req.set('Authorization', `Bearer ${token}`);
    if (productKey !== null) req = req.set('product-key', productKey);
    return req;
  };

  beforeAll(async () => {
    clock = new FakeClock(START);
    [keyA, keyB] = await Promise.all([makeKey('ES256', 'a1'), makeKey('ES256', 'b1')]);
    // No network: every product publishes a local key set; one product's key set is down.
    const keySets: Record<string, JWTVerifyGetKey> = {
      [JWKS_A]: createLocalJWKSet({ keys: [keyA.jwk] }),
      [JWKS_B]: createLocalJWKSet({ keys: [keyB.jwk] }),
      [JWKS_DOWN]: () => Promise.reject(new errors.JWKSTimeout()),
    };
    testApp = await createTestApp({
      clock,
      ids: new FakeIdGenerator(),
      imports: [IdentityModule, ContactsModule],
      controllers: [ProbeController],
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      customerTokenVerifier: new JoseCustomerTokenVerifier(clock, (uri) => keySets[uri] as JWTVerifyGetKey),
    });
    http = request(testApp.app.getHttpServer());
    connection = testApp.get<Connection>(MONGO_CONNECTION);
    contacts = testApp.get<ContactRepository>(CONTACT_REPOSITORY);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['products', 'product_groups', 'contacts', 'companies', 'agents', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
    await clearDirectory(testApp); // the entries of what was just deleted (ADR-0030 §3)
    const create = async (prefix: string): Promise<string> => expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: `Product ${prefix}`, prefix, ownerMembership: false, timeZone: 'America/Santiago' })).productId;
    [productA, productB, productUnconfigured, productDown] = [await create('AAA'), await create('BBB'), await create('CCC'), await create('DDD')];
    for (const [productId, issuer, jwksUri] of [[productA, ISSUER_A, JWKS_A], [productB, ISSUER_B, JWKS_B], [productDown, 'https://auth.down.example.net', JWKS_DOWN]] as const) {
      expectOk(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productId), productId, issuer, jwksUri }));
    }
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() });
  });

  it('authenticates a customer with the token their product signed and hands the use cases a CONTACT ActorRef', async () => {
    const res = await whoAmI(await customerToken()).expect(200);
    const contact = (await contacts.findByIdentity({ productId: productA, externalUserId: SECRET_USER })).unwrap();
    expect(res.body).toEqual({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: contact.id, productId: productA, companyScope: false });
    expect(res.headers['www-authenticate']).toBeUndefined();
    expect(contact.toSnapshot()).toMatchObject({ email: SECRET_EMAIL, displayName: SECRET_NAME });
  });

  // ADR-0023 "clave pública configurada" (ADR-0044): a product without a key set configures its public key; its customers' tokens verify with it, nothing fetched.
  it('authenticates a customer of a product that configured its public key instead of a key set URL', async () => {
    const own = await makeKey('EdDSA', 'c1');
    const { kid, kty, crv, x } = own.jwk;
    expectOk(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productUnconfigured), productId: productUnconfigured, issuer: 'https://auth.own-keys.example.com', publicKeys: [{ kid, kty, crv, x }] }));
    const token = await customerToken({ key: own, alg: 'EdDSA', claims: { iss: 'https://auth.own-keys.example.com' } });
    expect((await whoAmI(token, productUnconfigured).expect(200)).body).toMatchObject({ type: 'CONTACT', tenantId: TEST_TENANT_ID, productId: productUnconfigured });
    await whoAmI(await customerToken({ key: keyA, claims: { iss: 'https://auth.own-keys.example.com' } }), productUnconfigured).expect(401); // a key it did not configure
  });

  it('finds the same contact on every request and follows the claims when the product says they changed', async () => {
    const first = (await whoAmI(await customerToken()).expect(200)).body as { contactId: string };
    const again = (await whoAmI(await customerToken()).expect(200)).body as { contactId: string };
    expect(again.contactId).toBe(first.contactId);
    await whoAmI(await customerToken({ claims: { name: 'Canary Renamed' } })).expect(200);
    expect((await contacts.findById(first.contactId)).unwrap().toSnapshot().displayName).toBe('Canary Renamed');
    expect(await connection.collection('contacts').countDocuments({})).toBe(1);
  });

  it('opens company scope only when the product asks for it AND the contact belongs to a company', async () => {
    expectOk(await testApp.get(CreateCompany).execute({ actor: admin, name: 'Acme Construcciones' }));
    const withScope = (await whoAmI(await customerToken({ claims: { company: 'Acme Construcciones', companyScope: true } })).expect(200)).body as { companyScope: boolean };
    expect(withScope.companyScope).toBe(true);
    const withoutAsking = (await whoAmI(await customerToken({ claims: { company: 'Acme Construcciones' } })).expect(200)).body as { companyScope: boolean };
    expect(withoutAsking.companyScope).toBe(false);
    const noCompany = (await whoAmI(await customerToken({ claims: { sub: 'someone-else', email: 'x@other.example.org', company: 'Nobody S.A.', companyScope: true } })).expect(200)).body as { companyScope: boolean };
    expect(noCompany.companyScope).toBe(false); // a scope without a company means nothing
    const elsewhere = (await whoAmI(await customerToken({ claims: { company: 'Nobody S.A.', companyScope: true } })).expect(200)).body as { companyScope: boolean };
    expect(elsewhere.companyScope).toBe(false); // nor does one of a company that is not the one of the contact
  });

  it('keeps the contacts of two products apart: the same external user id in each is a different contact', async () => {
    const a = (await whoAmI(await customerToken()).expect(200)).body as { contactId: string; productId: string };
    const b = (await whoAmI(await customerToken({ key: keyB, claims: { iss: ISSUER_B, email: 'other@other.example.org' } }), productB).expect(200)).body as { contactId: string; productId: string };
    expect([a.productId, b.productId]).toEqual([productA, productB]);
    expect(a.contactId).not.toBe(b.contactId);
  });

  describe('rejects with ONE generic 401, challenging with Bearer, whatever was wrong', () => {
    const expectGeneric = async (res: request.Test): Promise<void> => {
      const answer = await res.expect(401);
      expect(answer.headers['content-type']).toContain('application/problem+json');
      expect(answer.headers['www-authenticate']).toBe('Bearer');
      expect(problemDetailsSchema.parse(answer.body)).toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    };
    const issued = async (extra: Record<string, unknown>, key = keyA): Promise<string> => customerToken({ key, claims: extra });

    it('without credentials, with another scheme or with garbage', async () => {
      await expectGeneric(whoAmI(undefined));
      await expectGeneric(http.get('/v1/probe/contact').set('product-key', productA).set('Authorization', 'Basic dXNlcjpwYXNz'));
      await expectGeneric(http.get('/v1/probe/contact').set('product-key', productA).set('Authorization', 'Bearer'));
      await expectGeneric(whoAmI('not-a-jwt'));
    });

    it('without a product key, with a key that is not an id and with one of a product that does not exist', async () => {
      await expectGeneric(whoAmI(await customerToken(), null));
      await expectGeneric(whoAmI(await customerToken(), 'not-a-uuid'));
      await expectGeneric(whoAmI(await customerToken(), '00000000-0000-7000-8000-0000000000ee'));
    });

    it('for a product that never configured how it verifies its customers', async () => {
      await expectGeneric(whoAmI(await customerToken(), productUnconfigured));
    });

    it('for a token of another audience: the staff token exchange, a Tasuke agent access token, a generic product token', async () => {
      for (const aud of ['tasuke-agent', 'tasuke-api', ISSUER_A]) await expectGeneric(whoAmI(await issued({ aud })));
      await expectGeneric(whoAmI(await issued({ aud: undefined })));
    });

    it('for an agent access token that Tasuke itself issued (golden rule 10: the two are never interchangeable)', async () => {
      const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: admin, displayName: 'Ada Lovelace' }));
      const { accessToken } = await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID);
      await expectGeneric(whoAmI(accessToken));
      const forged = await new SignJWT({ iss: 'tasuke', aud: 'tasuke-contact', sub: agentId, email: SECRET_EMAIL, name: SECRET_NAME, iat: now(), exp: now() + 60 })
        .setProtectedHeader({ alg: 'EdDSA', kid: 'tasuke-agent-test' })
        .sign(createPrivateKey(tasukePem)); // Tasuke's own key, the customer audience: still not the product's token
      await expectGeneric(whoAmI(forged));
    });

    it('for a token of another product, whichever product it is presented for', async () => {
      const tokenOfB = await customerToken({ key: keyB, claims: { iss: ISSUER_B } });
      await expectGeneric(whoAmI(tokenOfB, productA)); // B's token, A's key set and issuer
      await expectGeneric(whoAmI(await customerToken(), productB)); // A's token, B's key set and issuer
      await expectGeneric(whoAmI(await issued({ iss: ISSUER_B }), productA)); // A's key, B's issuer
    });

    it('for an expired token, a lifetime over fifteen minutes, an issuer that is not the product\'s and a signature that is not the product\'s', async () => {
      await expectGeneric(whoAmI(await issued({ iat: now() - 400, exp: now() - 60 })));
      await expectGeneric(whoAmI(await issued({ exp: now() + 3600 })));
      await expectGeneric(whoAmI(await issued({ iss: 'https://evil.example.test' })));
      await expectGeneric(whoAmI(await customerToken({ key: await makeKey('ES256', 'a1') }))); // right kid, another key
    });

    it('for alg none and HMAC, with the right issuer and audience', async () => {
      const unsecured = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify({ iss: ISSUER_A, aud: 'tasuke-contact', sub: 's', email: SECRET_EMAIL, name: 'n', iat: now(), exp: now() + 60 })).toString('base64url')}.`;
      await expectGeneric(whoAmI(unsecured));
      const hmac = await new SignJWT({ iss: ISSUER_A, aud: 'tasuke-contact', sub: 's', email: SECRET_EMAIL, name: 'n', iat: now(), exp: now() + 60 })
        .setProtectedHeader({ alg: 'HS256', kid: 'a1' })
        .sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
      await expectGeneric(whoAmI(hmac));
    });

    it('for claims a contact cannot be made of: no email, an address that is not one, a blank name', async () => {
      for (const claims of [{ email: undefined }, { email: 'jane' }, { name: '  ' }, { sub: undefined }]) await expectGeneric(whoAmI(await issued(claims)));
    });

    it('writing no contact for any of them', async () => {
      await whoAmI(await issued({ aud: 'tasuke-agent' })).expect(401);
      await whoAmI(await issued({ email: 'jane' })).expect(401);
      expect(await connection.collection('contacts').countDocuments({})).toBe(0);
    });
  });

  it('refuses the customer token on the agent endpoints too: the two guards never accept each other\'s tokens', async () => {
    await http.get('/v1/probe/agent').set('Authorization', `Bearer ${await customerToken()}`).expect(401);
  });

  it('answers a retryable 503 problem when the product\'s key set is down, not the 401 of a bad credential, logging only a reason code', async () => {
    const res = await whoAmI(await customerToken({ claims: { iss: 'https://auth.down.example.net' } }), productDown).expect(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.headers['www-authenticate']).toBeUndefined();
    expect(res.headers['retry-after']).toBe(RETRY_AFTER_SECONDS); // the same hint the agent token exchange gives: the outage is the product's key set, a retry may succeed
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ status: 503, code: 'CUSTOMER_IDENTITY_UNAVAILABLE', detail: 'An unexpected error occurred' });
    expect(JSON.stringify(res.body)).not.toMatch(/keys\.down|jwks|timeout/i);
    expect(lines.join('\n')).toContain(`contact_auth_identity_unavailable product=${productDown} reason=JWKS_TIMEOUT`);
  });

  it('never logs a token, the Authorization header, the address, the name or the external user id, and never echoes them', async () => {
    const good = await customerToken();
    const bad = await customerToken({ claims: { aud: 'tasuke-agent' } });
    const bodies = [
      (await whoAmI(good).expect(200)).text,
      (await whoAmI(bad).expect(401)).text,
      (await http.get('/v1/probe/contact').set('product-key', productA).set('Authorization', 'Bearer leaky-token-value').expect(401)).text,
    ];
    const everything = [...lines, ...bodies].join('\n');
    expect(lines.join('\n')).toContain('reason='); // the safe reason codes are logged...
    expect(everything).not.toMatch(new RegExp(`${good}|${bad}|leaky-token-value|Bearer|authorization|${SECRET_EMAIL}|${SECRET_NAME}|${SECRET_USER}|canary-1`, 'i')); // ...and nothing else
  });

  // ADR-0118 §7, §8: a product may sign HOST options (`tasuke_fields`) and trusted context (`tasuke_context`) into the token. They reach the use cases apart from the
  // actor, never change it (golden rule 9) and are never stored on the contact; a claim over its caps is the same generic 401 as any bad credential.
  describe('the custom field claims of the token (ADR-0118 §7, §8)', () => {
    const fieldClaims = {
      tasuke_fields: { projectId: { options: [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }] } },
      tasuke_context: { plan: 'enterprise', seats: 42 },
    };
    const withData = (token: string) => http.get('/v1/probe/contact-data').set('Authorization', `Bearer ${token}`).set('product-key', productA);

    it('hands the options and the context to the route, with the same actor as a token without them', async () => {
      const plain = (await whoAmI(await customerToken()).expect(200)).body as unknown;
      const res = await withData(await customerToken({ claims: fieldClaims })).expect(200);
      expect(res.body).toEqual({ actor: plain, data: { fieldOptions: { projectId: fieldClaims.tasuke_fields.projectId.options }, context: fieldClaims.tasuke_context } });
      expect((await whoAmI(await customerToken({ claims: fieldClaims })).expect(200)).body).toEqual(plain);
    });

    it('hands empty data for a token without the claims', async () => {
      expect(((await withData(await customerToken()).expect(200)).body as { data: unknown }).data).toEqual({ fieldOptions: {}, context: {} });
    });

    it('never stores the claims on the contact', async () => {
      await withData(await customerToken({ claims: fieldClaims })).expect(200);
      const stored = await connection.collection('contacts').find({}).toArray();
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored)).not.toMatch(/prj_123|Obra Las Condes|enterprise|tasuke_fields|tasuke_context|fieldOptions/);
    });

    it('answers the generic 401 for a claim over its caps, writing no contact and logging only a reason code', async () => {
      const oversize = { tasuke_fields: { projectId: { options: [{ value: 'canary-option-value', label: 'x'.repeat(121) }] } } };
      const answer = await withData(await customerToken({ claims: oversize })).expect(401);
      expect(answer.headers['www-authenticate']).toBe('Bearer');
      expect(problemDetailsSchema.parse(answer.body)).toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED', detail: 'Authentication failed' });
      expect(JSON.stringify(answer.body)).not.toMatch(/canary-option-value|projectId/);
      await withData(await customerToken({ claims: { tasuke_context: { plan: 'x'.repeat(201) } } })).expect(401);
      expect(await connection.collection('contacts').countDocuments({})).toBe(0);
      expect(lines.join('\n')).toContain('contact_auth_failed reason=INVALID_FIELD_CLAIMS');
      expect(lines.join('\n')).not.toMatch(/canary-option-value|projectId/);
    });
  });

  // ADR-0116 §2, §3: the widget of a product group sends `group-key`; the token is verified with the group's identity only, the contact is resolved by (groupId, sub)
  // and is the same person as the product widget's when the address is the same; the actor carries the group and no product.
  describe('a customer of a product group (ADR-0116)', () => {
    const ISSUER_G = 'https://auth.portal.example.com';
    let group: string;
    const asGroup = (token: string, headers: Record<string, string> = {}) => {
      let req = http.get('/v1/probe/contact').set('Authorization', `Bearer ${token}`);
      for (const [name, value] of Object.entries({ 'group-key': group, ...headers })) req = req.set(name, value);
      return req;
    };
    beforeEach(async () => {
      group = expectOk(await testApp.get(CreateProductGroup).execute({ actor: admin, name: 'Portal' })).groupId;
      expectOk(await testApp.get(ConfigureProductGroupCustomerIdentity).execute({ actor: admin, groupId: group, issuer: ISSUER_G, jwksUri: JWKS_A }));
    });

    it('authenticates the token the group signed and hands the use cases a CONTACT actor of the group, with no product', async () => {
      const res = await asGroup(await customerToken({ claims: { iss: ISSUER_G } })).expect(200);
      const contact = (await contacts.findByGroupIdentity({ groupId: group, externalUserId: SECRET_USER })).unwrap();
      expect(res.body).toEqual({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: contact.id, groupId: group, companyScope: false });
      expect(contact.toSnapshot().identities).toEqual([]);
    });

    it('is the same contact as the one the product widget made for the same address', async () => {
      const viaProduct = (await whoAmI(await customerToken()).expect(200)).body as { contactId: string };
      const viaGroup = (await asGroup(await customerToken({ claims: { iss: ISSUER_G, sub: 'portal-user' } })).expect(200)).body as { contactId: string };
      expect(viaGroup.contactId).toBe(viaProduct.contactId);
      expect((await contacts.findByGroupIdentity({ groupId: group, externalUserId: 'portal-user' })).unwrap().id).toBe(viaProduct.contactId);
      expect(await connection.collection('contacts').countDocuments({})).toBe(1);
    });

    it('answers the one generic 401 for both keys, a product\'s token for the group, the group\'s token for a product, and an unknown group', async () => {
      const expectGeneric = async (res: request.Test): Promise<void> => {
        const answer = await res.expect(401);
        expect(answer.headers['www-authenticate']).toBe('Bearer');
        expect(problemDetailsSchema.parse(answer.body)).toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED', detail: 'Authentication failed' });
      };
      const groupToken = await customerToken({ claims: { iss: ISSUER_G } });
      await expectGeneric(asGroup(groupToken, { 'product-key': productA }));
      await expectGeneric(asGroup(await customerToken())); // product A's issuer on the group's widget
      await expectGeneric(whoAmI(groupToken)); // the group's issuer on product A's widget
      await expectGeneric(asGroup(groupToken, { 'group-key': '00000000-0000-7000-8000-0000000000ef' }));
      expect(await connection.collection('contacts').countDocuments({})).toBe(0);
    });
    it('hands the group\'s widget the same flat claims (no namespacing by product)', async () => {
      const claims = { iss: ISSUER_G, tasuke_fields: { projectId: { options: [{ value: 'prj_123', label: 'Obra Las Condes' }] } }, tasuke_context: { plan: 'enterprise' } };
      const res = await http.get('/v1/probe/contact-data').set('Authorization', `Bearer ${await customerToken({ claims })}`).set('group-key', group).expect(200);
      const contact = (await contacts.findByGroupIdentity({ groupId: group, externalUserId: SECRET_USER })).unwrap();
      expect(res.body).toEqual({
        actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: contact.id, groupId: group, companyScope: false },
        data: { fieldOptions: { projectId: claims.tasuke_fields.projectId.options }, context: claims.tasuke_context },
      });
    });
  });
});
