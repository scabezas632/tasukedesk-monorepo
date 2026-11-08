import { accountNoticeListSchema, agentAvatarSchema, agentListSchema, agentPreferencesSchema, agentProfileSchema, meSchema, productAgentListSchema } from '@tasuke/contracts';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type request from 'supertest';
import { Logger } from '@nestjs/common';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentSignIns } from '../src/identity/application/ports/agent-sign-ins.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AgentSession } from '../src/identity/domain/agent-session.js';
import type { AgentSessionRepository } from '../src/identity/domain/agent-session.repository.js';
import { AGENT_SESSION_REPOSITORY, AGENT_SIGN_INS, AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import { configureProvider } from './support/identity-providers.js';
import { AgentIdentityProvider } from '../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../src/identity/domain/agent-identity-provider.repository.js';
import { NO_JIT } from '../src/identity/domain/oidc-settings.js';
import { ProviderPictureUnavailableError } from '../src/identity/domain/agent-profile.errors.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../src/identity/identity.tokens.js';
import type { ProviderPictureFetcher } from '../src/identity/application/ports/agent-avatars.js';
import type { SealedSecret } from '../src/shared/kernel/sealed-secret.js';
import { Err, Ok } from '../src/shared/kernel/result.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** Reads a binary answer whole (an image), whatever its media type. */
const binary = (res: request.Response, done: (error: Error | null, body: Buffer) => void): void => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/**
 * The agent profile through the real app (ADR-0102 §8): the avatar (upload, serving, removal), the preferences, the profile and the unlink, with the agent's own token
 * only. The guard authenticates; who may do what is the use cases' (golden rule 9). Tokens of the world name no session (`sid`), as those issued before sessions
 * were named; `sessionToken` issues one that does.
 */
describe('the agent profile through the app (ADR-0102 §8)', () => {
  /** The provider's picture, served locally: only the URL the session kept is known, any other is a failed download. */
  const PICTURE_URL = 'https://pictures.oidc.profile.example.com/ada.png';
  let png: Buffer;
  const pictures: ProviderPictureFetcher = { fetch: (url) => Promise.resolve(url === PICTURE_URL ? Ok(new Uint8Array(png)) : Err(new ProviderPictureUnavailableError('FETCH_FAILED'))) };
  const w = ticketingWorld({ providerPictureFetcher: pictures });

  beforeAll(async () => {
    png = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 30, b: 90 } } }).png().toBuffer();
    await configureProvider(w.app, TEST_TENANT_ID, 'profile-one', 'https://one.profile.example.com');
    await configureProvider(w.app, TEST_TENANT_ID, 'profile-two', 'https://two.profile.example.com');
    await configureOidcProvider('profile-oidc', 'https://oidc.profile.example.com');
  });

  /** An OIDC provider of the organization: a kind whose picture is trusted (§2.7). Its endpoints are never called: the session below is stored directly. */
  const configureOidcProvider = (slug: string, issuer: string): Promise<void> =>
    w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, async () => {
      const ctx = w.app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const provider = expectOk(AgentIdentityProvider.createOidc({
        kind: 'OIDC', slug, displayName: `Staff of ${slug}`, issuer, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 'sealed' as SealedSecret },
        redirectUris: ['https://desk.profile.example.com/auth/callback'], allowedDomains: [], jit: NO_JIT,
        endpoints: { authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUri: `${issuer}/keys` },
      }, ctx));
      expectOk(await w.app.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).save(provider));
    });
  const link = async (agentId: string, provider: string, subject: string) => expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider, subject }));
  /** A token naming an open panel session opened with that identity (and the picture its provider sent, when given), as the panel's are. */
  const sessionToken = async (agentId: string, provider: string, subject: string, pictureUrl?: string): Promise<Headers> => {
    const sessionId = await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, async () => {
      const ctx = w.app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const tokenHash = createHash('sha256').update(randomUUID()).digest('hex');
      const session = expectOk(AgentSession.open({ agentId, provider, subject, tokenHash, ...(pictureUrl === undefined ? {} : { pictureUrl }) }, { maxSeconds: 36_000, idleSeconds: 7_200 }, ctx));
      expectOk(await w.app.get<AgentSessionRepository>(AGENT_SESSION_REPOSITORY).save(session));
      return session.id;
    });
    return { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID, sessionId)).accessToken}` };
  };

  const upload = (who: Headers, bytes: Buffer = png, name = 'me.png') => w.as(w.http.put('/v1/me/avatar'), who).attach('file', bytes, name);
  const fetchAvatar = (who: Headers, url: string) => w.as(w.http.get(url), who).buffer(true).parse(binary);
  const profileOf = async (who: Headers) => agentProfileSchema.parse((await w.as(w.http.get('/v1/me/profile'), who).expect(200)).body);

  describe('the avatar', () => {
    it('stores an upload re-encoded and serves it, versioned and immutable, to another agent of the organization; /v1/me and the profile name it', async () => {
      const res = await upload(w.agent(w.ada)).expect(200);
      const avatar = agentAvatarSchema.parse(res.body);
      expect(avatar.url64).toBe(`/v1/agents/${w.ada}/avatar?size=64&v=${avatar.version}`);
      // Served by the key the stored avatar names, its storage id included.
      for (const [url, size] of [[avatar.url64, 64], [avatar.url256, 256]] as const) {
        const served = await fetchAvatar(w.agent(w.grace), url).expect(200);
        expect(served.headers['content-type']).toBe('image/webp');
        expect(served.headers['cache-control']).toBe('private, max-age=31536000, immutable');
        expect(served.headers['x-content-type-options']).toBe('nosniff');
        expect(await sharp(served.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: size, height: size });
      }
      const me = meSchema.parse((await w.as(w.http.get('/v1/me'), w.agent(w.ada)).expect(200)).body);
      expect(me).toMatchObject({ kind: 'AGENT', avatar });
      expect((await profileOf(w.agent(w.ada))).avatar).toEqual(avatar);
    });

    it('answers 404 for a version that is no longer the current one, and for an agent without an image', async () => {
      const first = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      const second = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      expect(second.version).toBeGreaterThan(first.version);
      const stale = await fetchAvatar(w.agent(w.grace), first.url64).expect(404);
      expect(stale.headers['cache-control'] ?? '').not.toContain('immutable'); // a 404 is never cached for a year
      await fetchAvatar(w.agent(w.grace), `/v1/agents/${w.grace}/avatar?size=64&v=1`).expect(404);
    });

    it('refuses an upload over 1 MB while it streams (413), a GIF however it is named (415) and a request without the file (422)', async () => {
      const big = Buffer.concat([png, Buffer.alloc(1024 * 1024)]);
      expect(w.problem(await upload(w.agent(w.ada), big).expect(413)).code).toBe('AVATAR_TOO_LARGE');
      const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]);
      expect(w.problem(await upload(w.agent(w.ada), gif, 'me.png').expect(415)).code).toBe('UNSUPPORTED_AVATAR_TYPE');
      expect(w.problem(await w.as(w.http.put('/v1/me/avatar'), w.agent(w.ada)).expect(422)).code).toBe('INVALID_AVATAR_IMAGE');
      expect((await profileOf(w.agent(w.ada))).avatar).toBeNull();
    });

    // One part only: anything next to the file is refused before the use case runs, so nothing is stored.
    it('refuses an upload with a second file or with any other field (400 problem), storing nothing', async () => {
      const twoFiles = await upload(w.agent(w.ada)).attach('other', png, 'other.png').expect(400);
      expect(twoFiles.headers['content-type']).toMatch(/^application\/problem\+json/);
      const extraField = await upload(w.agent(w.ada)).field('name', 'me').expect(400);
      expect(extraField.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect((await profileOf(w.agent(w.ada))).avatar).toBeNull();
    });

    it('stores the picture the trusted provider of THIS session sent, as an upload would be, and serves it', async () => {
      await link(w.ada, 'profile-oidc', 'ada-oidc-subject');
      const ada = await sessionToken(w.ada, 'profile-oidc', 'ada-oidc-subject', PICTURE_URL);
      const avatar = agentAvatarSchema.parse((await w.as(w.http.post('/v1/me/avatar/from-provider'), ada).expect(200)).body);
      expect(avatar.url256).toBe(`/v1/agents/${w.ada}/avatar?size=256&v=${avatar.version}`);
      const served = await fetchAvatar(w.agent(w.grace), avatar.url256).expect(200);
      expect(await sharp(served.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: 256, height: 256 });
      expect((await profileOf(ada)).avatar).toEqual(avatar);
      const changed = await w.connection.collection('outbox').findOne({ type: 'identity.agent-avatar-changed' });
      expect(changed?.['payload']).toMatchObject({ agentId: w.ada, avatarVersion: avatar.version, source: 'PROVIDER', provider: 'profile-oidc' });
      expect(JSON.stringify(changed)).not.toContain('pictures.oidc');
    });

    // ADR-0102 §8: the lists that already name an agent carry its image too, the URL /v1/me answers.
    it('shows the avatar in the agent lists: the product directory and the administration, null for the initials', async () => {
      const avatar = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      const directory = productAgentListSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/agents`), w.agent(w.grace)).expect(200)).body).items;
      expect(directory.find((row) => row.id === w.ada)?.avatar).toEqual(avatar);
      expect(directory.find((row) => row.id === w.grace)?.avatar).toBeNull();
      expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
      const administered = agentListSchema.parse((await w.as(w.http.get('/v1/agents'), w.agent(w.root)).expect(200)).body).items;
      expect(administered.find((row) => row.id === w.ada)?.avatar).toEqual(avatar);
      await fetchAvatar(w.agent(w.grace), avatar.url64).expect(200);
      expect(JSON.stringify(directory)).not.toMatch(/storageId/);
    });

    it('goes back to the initials with DELETE /v1/me/avatar, idempotently', async () => {
      const avatar = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      await w.as(w.http.delete('/v1/me/avatar'), w.agent(w.ada)).expect(204);
      await w.as(w.http.delete('/v1/me/avatar'), w.agent(w.ada)).expect(204);
      await fetchAvatar(w.agent(w.grace), avatar.url64).expect(404);
      expect((await profileOf(w.agent(w.ada))).avatar).toBeNull();
    });

    it('lets no other agent remove my avatar, and lets a TENANT_ADMIN remove it with a reason that is audited', async () => {
      const avatar = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      const remove = (who: Headers, body: object) => w.as(w.http.delete(`/v1/agents/${w.ada}/avatar`), who).send(body);
      expect(w.problem(await remove(w.agent(w.grace), { reason: 'INAPPROPRIATE' }).expect(403)).code).toBe('INSUFFICIENT_ROLE');
      await fetchAvatar(w.agent(w.grace), avatar.url64).expect(200);
      expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
      expect(w.problem(await remove(w.agent(w.root), { reason: 'BECAUSE' }).expect(422)).code).toBe('VALIDATION_FAILED');
      await remove(w.agent(w.root), { reason: 'INAPPROPRIATE' }).expect(204);
      await fetchAvatar(w.agent(w.grace), avatar.url64).expect(404);
      const removed = await w.connection.collection('outbox').findOne({ type: 'identity.agent-avatar-removed' });
      expect(removed?.['payload']).toMatchObject({ agentId: w.ada, avatarVersion: avatar.version, reason: 'INAPPROPRIATE', removedBy: w.root });
      // §2.10: the agent is told in the bell, with the reason and nothing else (never the admin, the image or a name).
      await w.dispatcher.drain();
      const notices = accountNoticeListSchema.parse((await w.as(w.http.get('/v1/me/account-notices'), w.agent(w.ada)).expect(200)).body);
      expect(notices.items.filter((notice) => notice.kind === 'AGENT_AVATAR_REMOVED')).toEqual([expect.objectContaining({ avatarRemoval: { reason: 'INAPPROPRIATE' }, readAt: null })]);
      expect(JSON.stringify(notices)).not.toContain(w.root);
    });

    it('tells nobody when the agent removes their own image', async () => {
      await upload(w.agent(w.ada)).expect(200);
      await w.as(w.http.delete('/v1/me/avatar'), w.agent(w.ada)).expect(204);
      await w.dispatcher.drain();
      const notices = accountNoticeListSchema.parse((await w.as(w.http.get('/v1/me/account-notices'), w.agent(w.ada)).expect(200)).body);
      expect(notices.items.filter((notice) => notice.kind === 'AGENT_AVATAR_REMOVED')).toEqual([]);
    });

    it('answers the provider picture as unavailable until the next sign-in when the token names no session', async () => {
      const problem = w.problem(await w.as(w.http.post('/v1/me/avatar/from-provider'), w.agent(w.ada)).expect(422));
      expect(problem).toMatchObject({ code: 'PROVIDER_PICTURE_UNAVAILABLE', field: 'picture', reason: 'SESSION_UNKNOWN' });
    });

    // §9.2: the erasure after a deactivation runs later, through the outbox (driven by hand here), and changes nothing once the agent is active again.
    it('brings an agent reactivated before the erasure ran back with initials and default preferences, its bytes deleted', async () => {
      const avatar = agentAvatarSchema.parse((await upload(w.agent(w.ada)).expect(200)).body);
      const bytesOfAvatar = () => w.connection.collection('agent_avatars.files').countDocuments({ filename: { $regex: `^${w.ada}/${avatar.version}\\.` } });
      expect(await bytesOfAvatar()).toBe(2); // one file per size
      await w.as(w.http.patch('/v1/me/preferences'), w.agent(w.ada)).send({ theme: 'dark' }).expect(200);
      expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
      await w.as(w.http.post(`/v1/agents/${w.ada}/deactivation`), w.agent(w.root)).expect(204);
      await w.as(w.http.post(`/v1/agents/${w.ada}/reactivation`), w.agent(w.root)).expect(204);
      await fetchAvatar(w.agent(w.grace), avatar.url64).expect(404);
      expect(await bytesOfAvatar()).toBe(0);
      const me = meSchema.parse((await w.as(w.http.get('/v1/me'), w.agent(w.ada)).expect(200)).body);
      expect(me).toMatchObject({ kind: 'AGENT', avatar: null, preferences: { theme: 'system' } });
      await w.dispatcher.drain();
      expect(await w.connection.collection('outbox').countDocuments({ type: 'identity.agent-avatar-removed' })).toBe(1);
    });
  });

  describe('agent tokens only (golden rule 10)', () => {
    it.each([
      ['GET', '/v1/me/profile'], ['PUT', '/v1/me/avatar'], ['DELETE', '/v1/me/avatar'], ['PATCH', '/v1/me/preferences'], ['DELETE', '/v1/me/identities/profile-one'],
    ] as const)('refuses a customer token and an API key on %s %s', async (method, path) => {
      const send = (headers: Headers) => w.as(w.http[method.toLowerCase() as 'get' | 'put' | 'delete' | 'patch'](path), headers);
      await send(await w.customer()).expect(401);
      await send(w.service(w.serviceKeyA)).expect(401);
    });

    it('refuses a customer token on an agent avatar', async () => {
      await w.as(w.http.get(`/v1/agents/${w.ada}/avatar?size=64&v=1`), await w.customer()).expect(401);
    });
  });

  describe('the preferences', () => {
    it('merges a partial update, answers them all, and /v1/me carries them', async () => {
      const res = await w.as(w.http.patch('/v1/me/preferences'), w.agent(w.ada)).send({ theme: 'dark', timeZone: 'America/Santiago', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } }).expect(200);
      expect(agentPreferencesSchema.parse(res.body)).toMatchObject({ theme: 'dark', timeZone: 'America/Santiago', inboxDensity: 'comfortable', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } });
      expect(meSchema.parse((await w.as(w.http.get('/v1/me'), w.agent(w.ada)).expect(200)).body)).toMatchObject({ preferences: { theme: 'dark' } });
      expect((await profileOf(w.agent(w.grace))).preferences.theme).toBe('system'); // another agent's are its own
    });

    it('refuses an unknown key, an unknown value and a notice that cannot be silenced, naming the field', async () => {
      const patch = (body: object) => w.as(w.http.patch('/v1/me/preferences'), w.agent(w.ada)).send(body).expect(422);
      expect(w.problem(await patch({ colour: 'red' })).code).toBe('VALIDATION_FAILED');
      expect(w.problem(await patch({ timeZone: 'Mars/Olympus' }))).toMatchObject({ code: 'INVALID_AGENT_PREFERENCES', field: 'timeZone' });
      expect(w.problem(await patch({ notifications: { SLA_BREACHED: { PANEL: false } } }))).toMatchObject({ code: 'INVALID_AGENT_PREFERENCES', field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' });
      expect(w.problem(await patch({ notifications: { TICKET_ASSIGNED: { PANEL: false } } }))).toMatchObject({ code: 'INVALID_AGENT_PREFERENCES', field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' });
    });

    it('never turns the bell off: no switch for every notice, under any shape, and nothing is stored', async () => {
      const patch = (body: object) => w.as(w.http.patch('/v1/me/preferences'), w.agent(w.ada)).send(body).expect(422);
      for (const body of [{ notifications: false }, { notifications: { PANEL: false } }, { notifications: { CUSTOMER_MESSAGE: false } }, { notificationsEnabled: false }]) {
        expect(w.problem(await patch(body)).code, JSON.stringify(body)).toBe('VALIDATION_FAILED');
      }
      for (const kind of ['*', 'ALL']) {
        expect(w.problem(await patch({ notifications: { [kind]: { PANEL: false } } }))).toMatchObject({ code: 'INVALID_AGENT_PREFERENCES', field: 'notifications', reason: 'UNKNOWN_NOTIFICATION_KIND' });
      }
      expect((await profileOf(w.agent(w.ada))).preferences.notifications).toEqual({});
    });
  });

  describe('the profile and the linked identities', () => {
    beforeEach(async () => {
      await link(w.ada, 'profile-one', 'ada-one-subject-canary');
      await link(w.ada, 'profile-two', 'ada-two-subject-canary');
    });

    it('answers the agent its profile: the e-mail here only, the identities with their provider and never a subject, the current one marked', async () => {
      const ada = await sessionToken(w.ada, 'profile-one', 'ada-one-subject-canary');
      const res = await w.as(w.http.get('/v1/me/profile'), ada).expect(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      const profile = agentProfileSchema.parse(res.body);
      expect(profile).toMatchObject({ id: w.ada, displayName: 'Ada Lovelace', displayNameProvider: 'profile-one', avatar: null });
      expect(profile.identities).toEqual([
        // Sessions stored directly, not opened by a sign-in: no last sign-in is known (ADR-0102 §4.2; agent-sessions.e2e-spec signs in for real).
        { provider: 'profile-one', providerDisplayName: 'Staff of profile-one', kind: 'BRIDGE', accountManagementUrl: null, current: true, lastSignInAt: null },
        { provider: 'profile-two', providerDisplayName: 'Staff of profile-two', kind: 'BRIDGE', accountManagementUrl: null, current: false, lastSignInAt: null },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('subject-canary');
      expect(JSON.stringify((await w.as(w.http.get('/v1/me'), ada).expect(200)).body)).not.toContain(profile.email ?? '@');
    });

    // ADR-0102 §4.2: the store of the last sign-ins failing never takes the profile down. The field is always answered (the contract): `null` for every identity.
    it('answers the profile without any last sign-in when the sign-ins cannot be read, and logs the agent id only', async () => {
      const signIns = w.app.get<AgentSignIns>(AGENT_SIGN_INS);
      const signedIn = { provider: 'profile-one', subject: 'ada-one-subject-canary' };
      // A recorded instant, so the null below is the failed read and not an empty store.
      await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => signIns.record(w.ada, signedIn, new Date('2026-11-06T17:05:00.000Z')));
      const ada = await sessionToken(w.ada, signedIn.provider, signedIn.subject);
      const lines: string[] = [];
      vi.spyOn(signIns, 'of').mockRejectedValueOnce(new Error('database unavailable'));
      vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => void lines.push(String(message)));
      try {
        const res = await w.as(w.http.get('/v1/me/profile'), ada).expect(200);
        const profile = agentProfileSchema.parse(res.body);
        expect(profile.identities.map((identity) => [identity.provider, identity.lastSignInAt])).toEqual([['profile-one', null], ['profile-two', null]]);
        expect(lines).toContain(`agent_sign_ins_not_read agentId=${w.ada}`);
        expect(lines.join('\n')).not.toMatch(/subject-canary|@/);
        expect((await profileOf(ada)).identities.map((identity) => identity.lastSignInAt)).toEqual(['2026-11-06T17:05:00.000Z', null]); // the next read has it again
      } finally {
        vi.restoreAllMocks();
        await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, () => signIns.forget(w.ada, [signedIn]));
      }
    });

    it('never unlinks the identity of the current session, unlinks another one, and fails closed when the token names no session', async () => {
      const ada = await sessionToken(w.ada, 'profile-one', 'ada-one-subject-canary');
      expect(w.problem(await w.as(w.http.delete('/v1/me/identities/profile-one'), ada).expect(409)).code).toBe('CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED');
      expect(w.problem(await w.as(w.http.delete('/v1/me/identities/profile-two'), w.agent(w.ada)).expect(409)).code).toBe('CURRENT_SESSION_UNKNOWN');
      await w.as(w.http.delete('/v1/me/identities/profile-two'), ada).expect(204);
      expect((await profileOf(ada)).identities.map((identity) => identity.provider)).toEqual(['profile-one']);
      expect(w.problem(await w.as(w.http.delete('/v1/me/identities/profile-two'), ada).expect(404)).code).toBe('IDENTITY_NOT_LINKED');
    });

    it('acts on the caller\'s own agent only: another agent\'s token never reaches my identities', async () => {
      const grace = await sessionToken(w.grace, 'profile-one', 'grace-subject');
      await w.as(w.http.delete('/v1/me/identities/profile-two'), grace).expect(404); // Grace holds none there: my identity is untouched
      expect((await profileOf(await sessionToken(w.ada, 'profile-one', 'ada-one-subject-canary'))).identities).toHaveLength(2);
    });
  });
});
