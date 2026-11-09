import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { decodeProtectedHeader, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';
import { InMemoryMcpSigningKeyRingRepository } from '../../../../../test/in-memory/in-memory-mcp-signing-key-ring.repository.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../../shared/domain/secret-sealing.errors.js';
import { McpSigningKeys } from '../../../application/mcp-signing-keys.js';
import { McpSigningKeyUnavailableError } from '../../../domain/mcp-token.errors.js';
import { mcpSigningKeyContextOf } from '../../../application/ports/mcp-signing-key-factory.js';
import { MCP_ACCESS_TOKEN_TTL_SECONDS, MCP_KEY_ROTATION_GRACE_SECONDS, MCP_RETIRED_KEY_RETENTION_SECONDS } from '../../../domain/mcp-signing-key-ring.js';
import { Ed25519McpSigningKeyFactory } from '../ed25519-mcp-signing-key-factory.js';
import { JoseMcpAccessTokens } from '../jose-mcp-access-tokens.js';

const ISSUER = 'https://acme.tasuke.example';
const AUDIENCE = 'https://acme.tasuke.example/v1/mcp';
const EXPECTED = { issuer: ISSUER, audience: AUDIENCE };
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const content = { issuer: ISSUER, audience: AUDIENCE, subject: AGENT, claims: { client_id: 'claude', scope: 'mcp:tickets' } };

const world = (canSeal = true) => {
  const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
  const sealer = new FakeSecretSealer(canSeal);
  const keys = new McpSigningKeys({ rings: new InMemoryMcpSigningKeyRingRepository(), factory: new Ed25519McpSigningKeyFactory(sealer, testTenants), clock, ids: new FakeIdGenerator() });
  const tokens = new JoseMcpAccessTokens({ keys, sealer, tenants: testTenants, clock });
  return { clock, keys, tokens };
};
const reasonOf = (result: Awaited<ReturnType<JoseMcpAccessTokens['verify']>>): string => expectErr(result, AuthenticationFailedError).reason;

describe('JoseMcpAccessTokens (ADR-0103 §3, RFC 9068)', () => {
  it('signs an at+jwt with the ring\'s signing key, 15 minutes of life, and verifies it', async () => {
    const { clock, tokens, keys } = world();

    const issued = expectOk(await tokens.sign(content));

    expect(issued.expiresIn).toBe(MCP_ACCESS_TOKEN_TTL_SECONDS);
    const header = decodeProtectedHeader(issued.accessToken);
    expect(header).toEqual({ alg: 'EdDSA', typ: 'at+jwt', kid: expectOk(await keys.signingKey()).kid });
    const verified = expectOk(await tokens.verify(issued.accessToken, EXPECTED));
    const now = Math.floor(clock.now().getTime() / 1000);
    expect(verified).toMatchObject({ kid: header.kid, subject: AGENT });
    expect(verified.claims).toMatchObject({ iss: ISSUER, aud: AUDIENCE, sub: AGENT, client_id: 'claude', scope: 'mcp:tickets', iat: now, exp: now + MCP_ACCESS_TOKEN_TTL_SECONDS });
    expect(verified.claims.jti).toEqual(expect.any(String));
  });

  it.each([
    ['another issuer', { issuer: 'https://globex.tasuke.example', audience: AUDIENCE }],
    ['another audience', { issuer: ISSUER, audience: 'tasuke-api' }],
  ])('refuses a token meant for %s', async (_, expected) => {
    const { tokens } = world();
    const { accessToken } = expectOk(await tokens.sign(content));

    expect(reasonOf(await tokens.verify(accessToken, expected))).toBe('INVALID_CLAIMS');
  });

  it('refuses an expired token', async () => {
    const { clock, tokens } = world();
    const { accessToken } = expectOk(await tokens.sign(content));
    clock.advance({ seconds: MCP_ACCESS_TOKEN_TTL_SECONDS + 60 });

    expect(reasonOf(await tokens.verify(accessToken, EXPECTED))).toBe('TOKEN_EXPIRED');
  });

  it('refuses a token of another type signed with the same key (RFC 9068 §4: typ at+jwt)', async () => {
    const { clock, tokens, keys } = world();
    const { accessToken } = expectOk(await tokens.sign(content));
    const kid = decodeProtectedHeader(accessToken).kid as string;
    const key = expectOk(await keys.signingKey());
    const pem = await new FakeSecretSealer().unseal(key.privateKey, mcpSigningKeyContextOf(testTenants.current(), kid));
    const now = Math.floor(clock.now().getTime() / 1000);
    const plainJwt = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA', kid, typ: 'JWT' }).setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(AGENT).setIssuedAt(now).setExpirationTime(now + 60).setJti('j').sign(createPrivateKey(pem));

    expect(reasonOf(await tokens.verify(plainJwt, EXPECTED))).toBe('INVALID_CLAIMS');
  });

  it('refuses a token signed by a key the ring does not hold, even with a kid it holds', async () => {
    const { clock, tokens } = world();
    const { accessToken } = expectOk(await tokens.sign(content));
    const kid = decodeProtectedHeader(accessToken).kid as string;
    const now = Math.floor(clock.now().getTime() / 1000);
    const forged = await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA', kid, typ: 'at+jwt' }).setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(AGENT).setIssuedAt(now).setExpirationTime(now + 60).setJti('j').sign(generateKeyPairSync('ed25519').privateKey);

    expect(reasonOf(await tokens.verify(forged, EXPECTED))).toBe('BAD_SIGNATURE');
    expect(reasonOf(await tokens.verify(accessToken.replace(/^[^.]+/, Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'at+jwt', kid: 'unknown' })).toString('base64url')), EXPECTED))).toBe('UNKNOWN_KEY');
  });

  it('refuses what is not a token', async () => {
    const { tokens } = world();

    expect(reasonOf(await tokens.verify('not-a-token', EXPECTED))).toBe('MALFORMED_TOKEN');
  });

  it('never verifies one organization\'s token in another: its ring does not hold the key', async () => {
    const { tokens } = world();
    const { accessToken } = expectOk(await tokens.sign(content));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect(reasonOf(await tokens.verify(accessToken, EXPECTED))).toBe('UNKNOWN_KEY');
      expectOk(await tokens.sign(content)); // the other organization now has a ring of its own
      expect(reasonOf(await tokens.verify(accessToken, EXPECTED))).toBe('UNKNOWN_KEY');
    });
  });

  it('keeps verifying a token of the previous key across a rotation, until no token of it can be alive', async () => {
    const { clock, tokens, keys } = world();
    const old = expectOk(await tokens.sign(content));
    const next = expectOk(await keys.rotate()).key;

    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS - 1 });
    const stillOld = expectOk(await tokens.sign(content)); // the previous key signs until the grace ends
    expect(decodeProtectedHeader(stillOld.accessToken).kid).toBe(decodeProtectedHeader(old.accessToken).kid);
    clock.advance({ seconds: 1 });
    const fresh = expectOk(await tokens.sign(content));
    expect(decodeProtectedHeader(fresh.accessToken).kid).toBe(next.kid);
    expect(expectOk(await tokens.verify(stillOld.accessToken, EXPECTED)).kid).toBe(decodeProtectedHeader(old.accessToken).kid);

    clock.advance({ seconds: MCP_RETIRED_KEY_RETENTION_SECONDS });
    expect(reasonOf(await tokens.verify(stillOld.accessToken, EXPECTED))).toBe('UNKNOWN_KEY');
    expect(expectOk(await tokens.verify(expectOk(await tokens.sign(content)).accessToken, EXPECTED)).kid).toBe(next.kid);
  });

  it('refuses to sign without a master key', async () => {
    const { tokens } = world(false);

    expectErr(await tokens.sign(content), SecretSealingNotConfiguredError);
  });
  it('answers a typed refusal, never a throw, when the private key cannot be unsealed (R3-unseal-untyped-refusal)', async () => {
    const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
    const sealer = new FakeSecretSealer();
    const keys = new McpSigningKeys({ rings: new InMemoryMcpSigningKeyRingRepository(), factory: new Ed25519McpSigningKeyFactory(sealer, testTenants), clock, ids: new FakeIdGenerator() });
    const broken = { available: true, seal: sealer.seal.bind(sealer), unseal: () => Promise.reject(new Error('The master key changed')) };
    const tokens = new JoseMcpAccessTokens({ keys, sealer: broken, tenants: testTenants, clock });
    expectErr(await tokens.sign(content), McpSigningKeyUnavailableError);
  });

  it.each([
    ['no key at all', '-----BEGIN PRIVATE KEY-----\nnot a key\n-----END PRIVATE KEY-----'],
    ['a key of another algorithm', generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()],
  ])('answers a typed refusal, never a throw, when what was unsealed is %s (R3-sign-throw-surface)', async (_label, pem) => {
    const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
    const sealer = new FakeSecretSealer();
    const keys = new McpSigningKeys({ rings: new InMemoryMcpSigningKeyRingRepository(), factory: new Ed25519McpSigningKeyFactory(sealer, testTenants), clock, ids: new FakeIdGenerator() });
    const damaged = { available: true, seal: sealer.seal.bind(sealer), unseal: () => Promise.resolve(pem) };
    const tokens = new JoseMcpAccessTokens({ keys, sealer: damaged, tenants: testTenants, clock });
    expectErr(await tokens.sign(content), McpSigningKeyUnavailableError);
  });

  it.each(['tasuke-api', 'tasuke-agent', 'tasuke-contact'])('refuses a token with the issuer tasuke and the audience %s, even signed with the ring (golden rule 10)', async (audience) => {
    const { tokens } = world();
    const { accessToken } = expectOk(await tokens.sign({ ...content, issuer: 'tasuke', audience }));
    expect(reasonOf(await tokens.verify(accessToken, EXPECTED))).toBe('INVALID_CLAIMS');
  });
});
