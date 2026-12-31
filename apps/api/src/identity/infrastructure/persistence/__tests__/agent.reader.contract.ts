import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { KnowledgeRole, ProductRole } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { nameWords } from '../../../application/agent-search.js';
import type { AgentListCriteria, AgentReader } from '../../../application/ports/agent.reader.js';
import { Agent } from '../../../domain/agent.js';
import type { AgentRepository } from '../../../domain/agent.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface AgentReaderWorld {
  readonly reader: AgentReader;
  readonly repository: AgentRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
const SECRET_EMAIL = 'ada.canary@example.test';
const SECRET_SUBJECT = 'subject-canary-123';

interface Seed {
  readonly tenantAdmin?: boolean;
  readonly active?: boolean;
  readonly roles?: ReadonlyArray<readonly [string, ProductRole]>;
  readonly knowledgeRoles?: ReadonlyArray<readonly [string, KnowledgeRole]>;
  readonly identities?: ReadonlyArray<readonly [string, string]>;
  readonly avatar?: boolean;
  readonly publisher?: boolean;
  readonly officer?: boolean;
}

/** The suite both the in-memory and the Mongo agent reader must pass (tdd-workflow, contract tests). */
export function agentReaderContract(make: () => Promise<AgentReaderWorld>): void {
  let world: AgentReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores an agent; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (name: string, options: Seed = {}): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: name, email: SECRET_EMAIL, ...(options.tenantAdmin === true ? { tenantAdmin: true } : {}) }, ctx));
    for (const [provider, subject] of options.identities ?? []) expectOk(agent.linkIdentity({ provider, subject }, ctx));
    for (const [productId, role] of options.roles ?? []) expectOk(agent.grantProductRole(productId, role, ctx));
    for (const [productId, role] of options.knowledgeRoles ?? []) expectOk(agent.grantKnowledgeRole(productId, role, ctx));
    if (options.publisher === true) expectOk(agent.grantBulletinPublisher(ctx));
    if (options.officer === true) expectOk(agent.grantPrivacyOfficer(ctx));
    if (options.avatar === true) expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
    if (options.active === false) expectOk(agent.deactivate(ctx));
    expectOk(await world.repository.save(agent));
    return agent.id;
  };
  const idsOf = async (criteria: AgentListCriteria): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('AgentReader contract', () => {
    it('lists the agents newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed('A'), await seed('B'), await seed('C'), await seed('D'), await seed('E')];
      expect(await idsOf({ limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ limit: 10 })).toEqual([e, d, c, b, a]);
      expect(await idsOf({ limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is registered between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed('A'), await seed('B'), await seed('C')];
      const first = await idsOf({ limit: 1 });
      await seed('Newer');
      expect(first).toEqual([c]);
      expect(await idsOf({ limit: 5, after: c })).toEqual([b, a]);
    });

    it('narrows to the agents that hold a role in a product, whatever the role, and never widens the list', async () => {
      const a = await seed('A', { roles: [[PRODUCT_A, 'AGENT']] });
      const b = await seed('B', { roles: [[PRODUCT_B, 'PRODUCT_ADMIN']] });
      const c = await seed('C', { roles: [[PRODUCT_A, 'SUPERVISOR'], [PRODUCT_B, 'AGENT']] });
      await seed('Nobody');
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([c, a]);
      expect(await idsOf({ productId: PRODUCT_B, limit: 10 })).toEqual([c, b]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 1, after: c })).toEqual([a]);
      expect(await idsOf({ productId: '00000000-0000-7000-8000-0000000000cc', limit: 10 })).toEqual([]);
    });

    // ADR-0170 §9: «Personas» asks for the people of one application. A product alone keeps asking for Desk, as before Dojo existed.
    it('narrows to the people with a Dojo role in a product only when it is asked for that application', async () => {
      const desk = await seed('Desk', { roles: [[PRODUCT_A, 'AGENT']] });
      const both = await seed('Both', { roles: [[PRODUCT_A, 'SUPERVISOR']], knowledgeRoles: [[PRODUCT_A, 'EDITOR']] });
      const writer = await seed('Writer', { knowledgeRoles: [[PRODUCT_A, 'AUTHOR']] });
      const elsewhere = await seed('Elsewhere', { knowledgeRoles: [[PRODUCT_B, 'AUTHOR']] });
      // A Desk PRODUCT_ADMIN administers both applications, so they are of the people of Dojo there, and only there.
      const owner = await seed('Owner', { roles: [[PRODUCT_A, 'PRODUCT_ADMIN'], [PRODUCT_B, 'AGENT']] });
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([owner, both, desk]);
      expect(await idsOf({ productId: PRODUCT_A, application: 'DESK', limit: 10 })).toEqual([owner, both, desk]);
      expect(await idsOf({ productId: PRODUCT_A, application: 'KNOWLEDGE', limit: 10 })).toEqual([owner, writer, both]);
      expect(await idsOf({ productId: PRODUCT_A, application: 'KNOWLEDGE', limit: 1, after: writer })).toEqual([both]);
      expect(await idsOf({ productId: PRODUCT_B, application: 'KNOWLEDGE', limit: 10 })).toEqual([elsewhere]);
      expect((await world.reader.findById(both)).unwrap()).toMatchObject({ memberships: [{ productId: PRODUCT_A, role: 'SUPERVISOR' }], knowledgeMemberships: [{ productId: PRODUCT_A, role: 'EDITOR' }] });
    });

    // ADR-0191 §2: whoever administers the organization is not one of them for doing so.
    it('narrows to the ones responsible for privacy', async () => {
      const officer = await seed('Officer', { officer: true });
      await seed('Root', { tenantAdmin: true });
      expect(await idsOf({ privacyOfficer: true, limit: 10 })).toEqual([officer]);
      expect(await idsOf({ privacyOfficer: true, words: ['roo'], limit: 10 })).toEqual([]);
    });

    // ADR-0173 §9: Shirase has no product; its people are who holds the role and the administrators of the organization.
    it('narrows to the people of Shirase: the role Publicador or the administration of the organization', async () => {
      const writer = await seed('Writer', { publisher: true });
      await seed('Desk', { roles: [[PRODUCT_A, 'PRODUCT_ADMIN']] });
      const root = await seed('Root', { tenantAdmin: true });
      expect(await idsOf({ holding: { application: 'BULLETINS' }, limit: 10 })).toEqual([root, writer]);
      expect(await idsOf({ holding: { application: 'BULLETINS' }, words: ['wri'], limit: 10 })).toEqual([writer]);
      expect(await idsOf({ holding: { application: 'BULLETINS' }, limit: 1, after: root })).toEqual([writer]);
      expect(await idsOf({ holding: { application: 'BULLETINS', productId: PRODUCT_A }, limit: 10 })).toEqual([]);
      expect((await world.reader.findById(writer)).unwrap().bulletinPublisher).toBe(true);
      expect((await world.reader.findById(root)).unwrap().bulletinPublisher).toBe(false);
    });

    // «Personas» finds people by name and by any application and any product (`POST /v1/agents/search`).
    it('narrows by what a person holds: an application in any product, a product in any application, or both', async () => {
      const desk = await seed('Desk', { roles: [[PRODUCT_A, 'AGENT']] });
      const writer = await seed('Writer', { knowledgeRoles: [[PRODUCT_B, 'AUTHOR']] });
      const owner = await seed('Owner', { roles: [[PRODUCT_B, 'PRODUCT_ADMIN']] });
      await seed('Nobody');
      expect(await idsOf({ holding: { application: 'DESK' }, limit: 10 })).toEqual([owner, desk]);
      expect(await idsOf({ holding: { application: 'KNOWLEDGE' }, limit: 10 })).toEqual([owner, writer]); // the PRODUCT_ADMIN of Desk counts in Dojo too
      expect(await idsOf({ holding: { productId: PRODUCT_B }, limit: 10 })).toEqual([owner, writer]);
      expect(await idsOf({ holding: { productId: PRODUCT_A }, limit: 10 })).toEqual([desk]);
      expect(await idsOf({ holding: { productId: PRODUCT_B, application: 'DESK' }, limit: 10 })).toEqual([owner]);
      expect(await idsOf({ holding: { productId: PRODUCT_B, application: 'KNOWLEDGE' }, limit: 10 })).toEqual([owner, writer]);
      expect(await idsOf({ holding: { productId: PRODUCT_A, application: 'KNOWLEDGE' }, limit: 10 })).toEqual([]);
      expect(await idsOf({ holding: { application: 'DESK' }, limit: 1, after: owner })).toEqual([desk]);
      expect(await idsOf({ holding: { productId: 'ada@example.test' }, limit: 10 })).toEqual([]);
    });

    it('matches every word typed to the beginning of a word of the name, ignoring case and accents', async () => {
      const ana = await seed('Ana García');
      const andres = await seed('Andrés Peña');
      const decomposed = await seed('Zoe\u0301 Garci\u0301a'); // the accents apart, as some systems store them
      const upper = await seed('ÁNGELA ÑUÑEZ');
      expect(await idsOf({ words: ['garcia', 'an'], limit: 10 })).toEqual([ana]);
      expect(await idsOf({ words: ['garcia'], limit: 10 })).toEqual([decomposed, ana]);
      expect(await idsOf({ words: ['garcia', 'zoe'], limit: 10 })).toEqual([decomposed]);
      expect(await idsOf({ words: ['an'], limit: 10 })).toEqual([upper, andres, ana]);
      expect(await idsOf({ words: ['pena'], limit: 10 })).toEqual([andres]);
      expect(await idsOf({ words: ['nunez'], limit: 10 })).toEqual([upper]);
      expect(await idsOf({ words: ['arcia'], limit: 10 })).toEqual([]); // the beginning of a word, never its middle
      expect(await idsOf({ words: ['cia'], limit: 10 })).toEqual([]);
      expect(await idsOf({ words: [], limit: 10 })).toEqual([]); // a text without a word finds nobody
      expect(await idsOf({ words: ['.*'], limit: 10 })).toEqual([]); // nothing typed is read as an expression
      expect(await idsOf({ words: ['an'], limit: 1, after: upper })).toEqual([andres]);
    });

    it('finds a name of any script as it is written, and without its marks', async () => {
      const typed = (text: string): Promise<string[]> => idsOf({ words: nameWords(text), limit: 10 });
      const kim = await seed('김민수');
      const gaku = await seed('Tanaka がく');
      const ahmad = await seed('أحمد');
      const zoya = await seed('Зо\u0301я Ёлкина');
      expect([await typed('김민'), await typed('김민수'), await typed('민수')]).toEqual([[kim], [kim], []]);
      expect([await typed('がく'), await typed('かく')]).toEqual([[gaku], [gaku]]);
      expect([await typed('أحمد'), await typed('احمد')]).toEqual([[ahmad], [ahmad]]);
      expect([await typed('ёлк'), await typed('елкина ЗОЯ')]).toEqual([[zoya], [zoya]]);
      const ipek = await seed('İpek Yıldız');
      expect([await typed('ipek'), await typed('YI')]).toEqual([[ipek], []]); // ı has no mark: it is another letter
    });

    it('takes the longest word a search may have, made of the letter with the most accents', async () => {
      const long = await seed('Ổ'.repeat(100));
      expect(await idsOf({ words: ['o'.repeat(100)], limit: 10 })).toEqual([long]);
      expect(await idsOf({ words: ['a'.repeat(100)], limit: 10 })).toEqual([]);
    });

    it('combines the words with what the person holds, within the tenant', async () => {
      const here = await seed('Ana Rojas', { roles: [[PRODUCT_A, 'AGENT']] });
      await seed('Ana Soto');
      await inTenant(OTHER_TENANT_ID, () => seed('Ana Vidal', { roles: [[PRODUCT_A, 'AGENT']] }));
      expect(await idsOf({ words: ['ana'], holding: { productId: PRODUCT_A }, limit: 10 })).toEqual([here]);
      expect(await idsOf({ words: ['vidal'], limit: 10 })).toEqual([]);
    });

    it('lists the inactive agents too, and says so', async () => {
      const gone = await seed('Gone', { active: false });
      const rows = await world.reader.page({ limit: 10 });
      expect(rows.find((row) => row.id === gone)).toMatchObject({ active: false });
    });

    it('says who the agent is, the platform mark, the role in each product and the providers, and nothing personal', async () => {
      const id = await seed('Ada Lovelace', { tenantAdmin: true, roles: [[PRODUCT_A, 'SUPERVISOR']], identities: [['google', SECRET_SUBJECT], ['product-bridge', 'u-9']] });
      const [row] = await world.reader.page({ limit: 1 });
      expect(row).toEqual({ id, displayName: 'Ada Lovelace', active: true, tenantAdmin: true, bulletinPublisher: false, privacyOfficer: false, memberships: [{ productId: PRODUCT_A, role: 'SUPERVISOR' }], knowledgeMemberships: [], identities: [{ provider: 'google' }, { provider: 'product-bridge' }], avatar: null });
      expect(JSON.stringify(row)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}|u-9`));
      expect(Object.keys(row ?? {}).sort()).toEqual(['active', 'avatar', 'bulletinPublisher', 'displayName', 'id', 'identities', 'knowledgeMemberships', 'memberships', 'privacyOfficer', 'tenantAdmin']);
    });

    // ADR-0102 §8: the lists that name an agent show its image, by the avatar the agent holds (version and the storage id of its bytes).
    it('says which avatar the agent holds, the one its profile serves', async () => {
      const id = await seed('Ada', { avatar: true });
      const stored = (await world.repository.findById(id)).unwrap().toSnapshot().avatar;
      expect(stored).not.toBeNull();
      expect((await world.reader.page({ limit: 1 }))[0]?.avatar).toEqual(stored);
      expect((await world.reader.findById(id)).unwrap().avatar).toEqual(stored);
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed('A');
      expect(await idsOf({ productId: 'ada@example.test', limit: 5 })).toEqual([]);
      expect(await idsOf({ after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    describe('findById', () => {
      it('answers the row of the agent, the same one the list shows', async () => {
        const id = await seed('Ada', { roles: [[PRODUCT_A, 'AGENT']], identities: [['google', SECRET_SUBJECT]] });
        const found = await world.reader.findById(id);
        expect(found.unwrap()).toEqual((await world.reader.page({ limit: 1 }))[0]);
      });

      it('answers None for an agent that does not exist and for text that is not an id', async () => {
        await seed('Ada');
        expect((await world.reader.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.reader.findById('ada@example.test')).isNone()).toBe(true);
        expect((await world.reader.findById('')).isNone()).toBe(true);
      });
    });

    it('lists and finds only the agents of the tenant of the context: "all" means all in the tenant (ADR-0030)', async () => {
      const here = await seed('Here', { tenantAdmin: true, roles: [[PRODUCT_A, 'AGENT']] });
      const there = await inTenant(OTHER_TENANT_ID, () => seed('There', { roles: [[PRODUCT_A, 'AGENT']] }));
      expect(await idsOf({ limit: 10 })).toEqual([here]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ limit: 10 }))).toEqual([there]);
      expect((await world.reader.findById(there)).isNone()).toBe(true);
      expect((await inTenant(OTHER_TENANT_ID, () => world.reader.findById(here))).isNone()).toBe(true);
    });
  });
}
