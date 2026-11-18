import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { automationRuleSchema, productGroupListSchema, productGroupSchema, productGroupTopicsSchema, productGroupWidgetAppearanceSchema } from '@tasuke/contracts';
import type { ProductGroup } from '@tasuke/contracts';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** The issuer the world configured for product A (`ticketing-world.ts`): a group cannot take it (ADR-0116 §1). */
const ISSUER_OF_PRODUCT_A = 'https://auth.acme.example.com';
const GROUP_ISSUER = 'https://login.suite.example.com';

/**
 * ADR-0116 §1, §4-§6, §10: the TENANT_ADMIN administers product groups through the real app: the group, its customer identity, its members, its aliases and its
 * widget appearance. Nobody else may, and an issuer is unique among products and groups. Another organization never sees a group (`cross-tenant-routes`).
 */
describe('product groups through the app: /v1/product-groups', () => {
  const world = configurationWorld();
  const { w } = world;
  const owner = (): Headers => world.owner;
  const base = '/v1/product-groups';

  beforeEach(async () => {
    await w.connection.collection('product_groups').deleteMany({}); // the world clears only the collections it knows
  });

  const create = async (name = 'Acme suite'): Promise<string> => ((await w.as(w.http.post(base), owner()).send({ name }).expect(201)).body as { id: string }).id;
  const read = async (groupId: string): Promise<ProductGroup> => productGroupSchema.parse((await w.as(w.http.get(`${base}/${groupId}`), owner()).expect(200)).body);
  const levelOneTopicOf = async (productId: string, name: string): Promise<string> => {
    const admin = await world.productAdminOf(productId);
    return ((await w.as(w.http.post(`/v1/products/${productId}/topics`), admin).send({ name }).expect(201)).body as { id: string }).id;
  };

  it('lets the TENANT_ADMIN create, list, read, rename and delete a group', async () => {
    const groupId = await create();
    expect(productGroupListSchema.parse((await w.as(w.http.get(base), owner()).expect(200)).body).items).toEqual([
      { id: groupId, name: 'Acme suite', memberIds: [], aliasCount: 0, customerIdentityConfigured: false },
    ]);
    await w.as(w.http.put(`${base}/${groupId}/name`), owner()).send({ name: 'Acme' }).expect(204);
    expect(await read(groupId)).toMatchObject({ id: groupId, name: 'Acme', memberIds: [], customerIdentity: null, aliases: [] });
    await w.as(w.http.delete(`${base}/${groupId}`), owner()).expect(204);
    expect(w.problem(await w.as(w.http.get(`${base}/${groupId}`), owner()).expect(404))).toMatchObject({ code: 'PRODUCT_GROUP_NOT_FOUND' });
    expect(await w.count('product_groups')).toBe(0);
  });

  it('configures the customer identity, never answering the key set URL', async () => {
    const groupId = await create();
    await w.as(w.http.put(`${base}/${groupId}/customer-identity`), owner()).send({ issuer: GROUP_ISSUER, jwksUri: 'https://keys.suite.example.com/jwks.json?k=canary', allowedOrigins: ['https://app.suite.example.com'] }).expect(204);
    const res = await w.as(w.http.get(`${base}/${groupId}`), owner()).expect(200);
    expect(productGroupSchema.parse(res.body).customerIdentity).toMatchObject({ issuer: GROUP_ISSUER, keySource: 'JWKS', jwksHost: 'keys.suite.example.com', allowedOrigins: ['https://app.suite.example.com'] });
    expect(JSON.stringify(res.body)).not.toMatch(/canary|jwksUri/);
  });

  it('refuses with 409 CUSTOMER_ISSUER_TAKEN the issuer of a product, and the issuer of another group', async () => {
    const [first, second] = [await create('First'), await create('Second')];
    const identity = (issuer: string) => ({ issuer, jwksUri: 'https://keys.suite.example.com/jwks.json' });
    expect(w.problem(await w.as(w.http.put(`${base}/${first}/customer-identity`), owner()).send(identity(ISSUER_OF_PRODUCT_A)).expect(409))).toMatchObject({ code: 'CUSTOMER_ISSUER_TAKEN' });
    await w.as(w.http.put(`${base}/${first}/customer-identity`), owner()).send(identity(GROUP_ISSUER)).expect(204);
    expect(w.problem(await w.as(w.http.put(`${base}/${second}/customer-identity`), owner()).send(identity(GROUP_ISSUER)).expect(409))).toMatchObject({ code: 'CUSTOMER_ISSUER_TAKEN' });
  });

  it('adds and removes members; removing one takes its aliases with it', async () => {
    const groupId = await create();
    const topicId = await levelOneTopicOf(w.productA, 'Billing');
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(204);
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productB }).expect(204);
    expect(w.problem(await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(409))).toMatchObject({ code: 'PRODUCT_GROUP_MEMBER_ALREADY_EXISTS' });
    expect(w.problem(await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: UNKNOWN }).expect(404))).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId: w.productA, topicId }).expect(201);
    await w.as(w.http.delete(`${base}/${groupId}/members/${w.productA}`), owner()).expect(204);
    expect(await read(groupId)).toMatchObject({ memberIds: [w.productB], aliases: [] });
    expect(w.problem(await w.as(w.http.delete(`${base}/${groupId}/members/${w.productA}`), owner()).expect(404))).toMatchObject({ code: 'PRODUCT_GROUP_MEMBER_NOT_FOUND' });
  });

  it('adds, renames, reorders and removes aliases', async () => {
    const groupId = await create();
    const [billing, access] = [await levelOneTopicOf(w.productA, 'Billing'), await levelOneTopicOf(w.productA, 'Access')];
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(204);
    const add = async (body: object): Promise<string> => ((await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send(body).expect(201)).body as { id: string }).id;
    const first = await add({ productId: w.productA, topicId: billing });
    const second = await add({ productId: w.productA, topicId: access, label: 'Sign-in' });
    expect(w.problem(await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId: w.productA, topicId: access, label: 'Billing' }).expect(409))).toMatchObject({ code: 'ALIAS_LABEL_TAKEN' });
    await w.as(w.http.put(`${base}/${groupId}/aliases/${first}/label`), owner()).send({ label: 'Payments' }).expect(204);
    await w.as(w.http.put(`${base}/${groupId}/aliases/order`), owner()).send({ aliasIds: [second, first] }).expect(204);
    expect((await read(groupId)).aliases).toEqual([
      { id: second, productId: w.productA, topicId: access, label: 'Sign-in', available: true },
      { id: first, productId: w.productA, topicId: billing, label: 'Payments', available: true },
    ]);
    await w.as(w.http.delete(`${base}/${groupId}/aliases/${second}`), owner()).expect(204);
    expect(w.problem(await w.as(w.http.delete(`${base}/${groupId}/aliases/${second}`), owner()).expect(404))).toMatchObject({ code: 'ALIAS_NOT_FOUND' });
    expect((await read(groupId)).aliases.map((alias) => alias.id)).toEqual([first]);
  });

  it('refuses with 422 an alias of a product that is not a member, or of a topic that is not an active level-1 topic of it', async () => {
    const groupId = await create();
    const topicOfB = await levelOneTopicOf(w.productB, 'Billing');
    expect(w.problem(await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId: w.productB, topicId: topicOfB }).expect(422))).toMatchObject({ code: 'ALIAS_PRODUCT_NOT_IN_GROUP' });
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(204);
    expect(w.problem(await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId: w.productA, topicId: topicOfB }).expect(422))).toMatchObject({ code: 'ALIAS_TOPIC_NOT_AVAILABLE' });
  });

  it('reads and replaces the widget appearance of the group over the organization', async () => {
    const groupId = await create();
    const initial = productGroupWidgetAppearanceSchema.parse((await w.as(w.http.get(`${base}/${groupId}/widget-appearance`), owner()).expect(200)).body);
    expect(initial.options).toEqual({});
    const saved = productGroupWidgetAppearanceSchema.parse((await w.as(w.http.put(`${base}/${groupId}/widget-appearance`), owner()).send({ theme: 'dark' }).expect(200)).body);
    expect(saved.options).toMatchObject({ theme: 'dark' });
    expect(productGroupWidgetAppearanceSchema.parse((await w.as(w.http.get(`${base}/${groupId}/widget-appearance`), owner()).expect(200)).body).options).toMatchObject({ theme: 'dark' });
  });

  it('reads the level-1 topics of every member for the alias editor, to a TENANT_ADMIN without a role in the products', async () => {
    const groupId = await create();
    const billing = await levelOneTopicOf(w.productA, 'Billing');
    const admin = await world.productAdminOf(w.productA);
    await w.as(w.http.post(`/v1/products/${w.productA}/topics`), admin).send({ name: 'Cards', parentTopicId: billing }).expect(201);
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(204);
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productB }).expect(204);
    await w.as(w.http.get(`/v1/products/${w.productA}/topics`), owner()).expect(403); // the product's own list stays for its members
    const body = productGroupTopicsSchema.parse((await w.as(w.http.get(`${base}/${groupId}/topics`), owner()).expect(200)).body);
    expect(body.items.map((item) => item.productId)).toEqual([w.productA, w.productB]);
    expect(body.items[0]?.topics).toContainEqual({ id: billing, name: 'Billing', archived: false });
    expect(body.items[0]?.topics.map((topic) => topic.name)).not.toContain('Cards');
  });

  it('uploads, previews and removes the group\'s own logo, which the public appearance of the group then names (ADR-0116 §5)', async () => {
    const groupId = await create();
    const logos = `${base}/${groupId}/widget-appearance/logos`;
    const png = await sharp({ create: { width: 120, height: 40, channels: 4, background: { r: 15, g: 118, b: 110, alpha: 1 } } }).png().toBuffer();
    expect(w.problem(await w.as(w.http.get(`${logos}/light`), owner()).expect(404))).toMatchObject({ code: 'WIDGET_LOGO_NOT_FOUND' });
    const uploaded = productGroupWidgetAppearanceSchema.parse((await w.as(w.http.put(`${logos}/light`), owner()).attach('file', png, 'logo.png').expect(200)).body);
    const ref = uploaded.options.logo?.light;
    expect(ref).toBeDefined();
    expect(uploaded.resolved.logo).toEqual({ light: ref, dark: ref });
    const preview = await w.as(w.http.get(`${logos}/dark`), owner()).buffer(true).expect(200);
    expect(preview.headers['content-type']).toBe('image/webp');
    const removed = productGroupWidgetAppearanceSchema.parse((await w.as(w.http.delete(`${logos}/light`), owner()).expect(200)).body);
    expect(removed.options).toEqual({});
    const admin = await world.productAdminOf(w.productA);
    expect(w.problem(await w.as(w.http.put(`${logos}/light`), admin).attach('file', png, 'logo.png').expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await w.as(w.http.delete(`${logos}/light`), admin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await w.as(w.http.get(`${base}/${groupId}/topics`), admin).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect(w.problem(await w.as(w.http.put(`${base}/${UNKNOWN}/widget-appearance/logos/light`), owner()).attach('file', png, 'logo.png').expect(404))).toMatchObject({ code: 'PRODUCT_GROUP_NOT_FOUND' });
  });

  it('answers 404 PRODUCT_GROUP_NOT_FOUND for a group that does not exist, or for text that is not an id', async () => {
    for (const groupId of [UNKNOWN, 'not-an-id']) {
      expect(w.problem(await w.as(w.http.get(`${base}/${groupId}`), owner()).expect(404))).toMatchObject({ code: 'PRODUCT_GROUP_NOT_FOUND' });
      expect(w.problem(await w.as(w.http.put(`${base}/${groupId}/name`), owner()).send({ name: 'X' }).expect(404))).toMatchObject({ code: 'PRODUCT_GROUP_NOT_FOUND' });
    }
  });

  it('refuses every agent that is not a TENANT_ADMIN with 403 PRODUCT_ADMINISTRATION_NOT_ALLOWED, a PRODUCT_ADMIN and an AGENT included, writing nothing', async () => {
    const groupId = await create();
    await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId: w.productA }).expect(204);
    const topicId = await levelOneTopicOf(w.productA, 'Billing');
    const aliasId = ((await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId: w.productA, topicId }).expect(201)).body as { id: string }).id;
    const refused = [await world.productAdminOf(w.productA), w.agent(w.ada)];
    for (const who of refused) {
      for (const send of [
        () => w.as(w.http.get(base), who),
        () => w.as(w.http.post(base), who).send({ name: 'Hijack' }),
        () => w.as(w.http.get(`${base}/${groupId}`), who),
        () => w.as(w.http.put(`${base}/${groupId}/name`), who).send({ name: 'Hijack' }),
        () => w.as(w.http.put(`${base}/${groupId}/customer-identity`), who).send({ issuer: GROUP_ISSUER, jwksUri: 'https://keys.suite.example.com/jwks.json' }),
        () => w.as(w.http.post(`${base}/${groupId}/members`), who).send({ productId: w.productB }),
        () => w.as(w.http.delete(`${base}/${groupId}/members/${w.productA}`), who),
        () => w.as(w.http.post(`${base}/${groupId}/aliases`), who).send({ productId: w.productA, topicId }),
        () => w.as(w.http.put(`${base}/${groupId}/aliases/order`), who).send({ aliasIds: [aliasId] }),
        () => w.as(w.http.put(`${base}/${groupId}/aliases/${aliasId}/label`), who).send({ label: 'Hijack' }),
        () => w.as(w.http.delete(`${base}/${groupId}/aliases/${aliasId}`), who),
        () => w.as(w.http.get(`${base}/${groupId}/widget-appearance`), who),
        () => w.as(w.http.put(`${base}/${groupId}/widget-appearance`), who).send({ theme: 'dark' }),
        () => w.as(w.http.delete(`${base}/${groupId}`), who),
      ]) {
        expect(w.problem(await send().expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
      }
    }
    expect(await read(groupId)).toMatchObject({ name: 'Acme suite', memberIds: [w.productA], customerIdentity: null, aliases: [{ id: aliasId, label: 'Billing' }] });
  });

  it('refuses with 422 VALIDATION_FAILED a path id past its bound on the routes that only take ids', async () => {
    const groupId = await create();
    const tooLong = 'x'.repeat(101);
    for (const send of [
      () => w.as(w.http.get(`${base}/${tooLong}`), owner()),
      () => w.as(w.http.delete(`${base}/${tooLong}`), owner()),
      () => w.as(w.http.delete(`${base}/${groupId}/members/${tooLong}`), owner()),
      () => w.as(w.http.delete(`${base}/${groupId}/aliases/${tooLong}`), owner()),
      () => w.as(w.http.get(`${base}/${tooLong}/widget-appearance`), owner()),
    ]) {
      const res = await send().expect(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res)).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(await w.count('product_groups')).toBe(1);
  });

  it('answers 401 without a credential', async () => {
    await w.http.get(base).expect(401);
  });

  it.each([
    ['a blank name', 'POST', '', { name: '  ' }],
    ['an unknown member of the body', 'POST', '', { name: 'Acme', members: [] }],
    ['an alias without its topic', 'POST', '/aliases', { productId: UNKNOWN }],
    ['an order that is not a list', 'PUT', '/aliases/order', { aliasIds: 'all' }],
    ['an identity without its issuer', 'PUT', '/customer-identity', { jwksUri: 'https://keys.suite.example.com/jwks.json' }],
  ] as const)('refuses %s with 422 VALIDATION_FAILED as a problem', async (_, method, suffix, body) => {
    const groupId = suffix === '' ? '' : `/${await create()}`;
    const path = `${base}${groupId}${suffix}`;
    const res = await w.as(method === 'POST' ? w.http.post(path) : w.http.put(path), owner()).send(body).expect(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(w.problem(res)).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  describe('deleting a topic or a product takes its aliases from the groups (ADR-0116 §10)', () => {
    const memberWithAlias = async (groupId: string, productId: string, topicId: string): Promise<string> => {
      await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId }).expect(204);
      return ((await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId, topicId }).expect(201)).body as { id: string }).id;
    };

    it('lists the aliases of a topic in its usages, and its delete removes them from every group', async () => {
      const [portal, app] = [await create('Portal'), await create('App')];
      const [billing, access] = [await levelOneTopicOf(w.productA, 'Billing'), await levelOneTopicOf(w.productA, 'Access')];
      const inPortal = await memberWithAlias(portal, w.productA, billing);
      const kept = ((await w.as(w.http.post(`${base}/${portal}/aliases`), owner()).send({ productId: w.productA, topicId: access }).expect(201)).body as { id: string }).id;
      const inApp = await memberWithAlias(app, w.productA, billing);
      const admin = await world.productAdminOf(w.productA);
      expect((await w.as(w.http.get(`/v1/topics/${billing}/usages`), admin).expect(200)).body).toMatchObject({
        groupAliases: [{ groupId: portal, groupName: 'Portal', aliasId: inPortal, label: 'Billing' }, { groupId: app, groupName: 'App', aliasId: inApp, label: 'Billing' }],
      });
      await w.as(w.http.delete(`/v1/topics/${billing}`), admin).expect(204);
      expect((await read(portal)).aliases.map((alias) => alias.id)).toEqual([kept]);
      expect((await read(app)).aliases).toEqual([]);
    });

    it('counts the aliases of a product in its usages, and its delete takes it out of every group with them', async () => {
      const groupId = await create();
      await memberWithAlias(groupId, w.productA, await levelOneTopicOf(w.productA, 'Billing'));
      const kept = await memberWithAlias(groupId, w.productB, await levelOneTopicOf(w.productB, 'Access'));
      await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), owner()).expect(204);
      expect(((await w.as(w.http.get(`/v1/products/${w.productA}/usages`), owner()).expect(200)).body as { groupAliases: number }).groupAliases).toBe(1);
      await w.as(w.http.delete(`/v1/products/${w.productA}`), owner()).expect(204);
      expect(await read(groupId)).toMatchObject({ memberIds: [w.productB], aliases: [{ id: kept }] });
    });
  });
  describe('automation rules on an alias (ADR-0116 §14)', () => {
    beforeEach(async () => {
      await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_rule_tombstones'].map((name) => w.connection.collection(name).deleteMany({})));
    });

    const aliasOf = async (groupId: string, productId: string, topicName: string): Promise<string> => {
      const topicId = await levelOneTopicOf(productId, topicName);
      await w.as(w.http.post(`${base}/${groupId}/members`), owner()).send({ productId }).expect(204);
      return ((await w.as(w.http.post(`${base}/${groupId}/aliases`), owner()).send({ productId, topicId }).expect(201)).body as { id: string }).id;
    };
    const ruleOn = (aliasId: string, name = 'Por alias') => ({
      name,
      enabled: true,
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: aliasId }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
      stopProcessing: false,
    });
    const createRule = async (productId: string, body: object): Promise<string> =>
      ((await w.as(w.http.post(`/v1/products/${productId}/automation-rules`), await world.productAdminOf(productId)).send(body).expect(201)).body as { id: string }).id;
    const ruleOf = async (productId: string, ruleId: string) =>
      automationRuleSchema.parse((await w.as(w.http.get(`/v1/products/${productId}/automation-rules/${ruleId}`), await world.productAdminOf(productId)).expect(200)).body);

    it('takes only an alias that points at the rule\'s product, and refuses another with 422 AUTOMATION_RULE_ALIAS_UNAVAILABLE', async () => {
      const groupId = await create();
      const [ours, theirs] = [await aliasOf(groupId, w.productA, 'Billing'), await aliasOf(groupId, w.productB, 'Access')];
      const ruleId = await createRule(w.productA, ruleOn(ours));
      expect((await ruleOf(w.productA, ruleId)).conditions.all[0]).toEqual({ field: 'ALIAS', operator: 'IS', value: ours });
      for (const aliasId of [theirs, UNKNOWN]) {
        const res = await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), await world.productAdminOf(w.productA)).send(ruleOn(aliasId)).expect(422);
        expect(w.problem(res)).toMatchObject({ code: 'AUTOMATION_RULE_ALIAS_UNAVAILABLE', field: 'conditions' });
      }
    });

    it('pauses the rules that name an alias, without that condition, when the alias, its member or its group is removed', async () => {
      const groupId = await create();
      const [byHand, byMember] = [await aliasOf(groupId, w.productA, 'Billing'), await aliasOf(groupId, w.productB, 'Access')];
      const other = await create('Partners');
      const inOther = await aliasOf(other, w.productA, 'Support');
      const [first, second, third] = [await createRule(w.productA, ruleOn(byHand, 'Uno')), await createRule(w.productB, ruleOn(byMember, 'Dos')), await createRule(w.productA, ruleOn(inOther, 'Tres'))];
      await w.as(w.http.delete(`${base}/${groupId}/aliases/${byHand}`), owner()).expect(204);
      await w.as(w.http.delete(`${base}/${groupId}/members/${w.productB}`), owner()).expect(204);
      expect(await ruleOf(w.productA, third)).toMatchObject({ enabled: true });
      await w.as(w.http.delete(`${base}/${other}`), owner()).expect(204);
      for (const [productId, ruleId] of [[w.productA, first], [w.productB, second], [w.productA, third]] as const) {
        expect(await ruleOf(productId, ruleId)).toMatchObject({ enabled: false, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] } });
      }
    });

    it('lists the rules that name an alias of a topic in its usages, and its delete pauses them', async () => {
      const groupId = await create();
      const aliasId = await aliasOf(groupId, w.productA, 'Billing');
      const topicId = (await read(groupId)).aliases[0]?.topicId as string;
      const ruleId = await createRule(w.productA, ruleOn(aliasId));
      const admin = await world.productAdminOf(w.productA);
      expect((await w.as(w.http.get(`/v1/topics/${topicId}/usages`), admin).expect(200)).body).toMatchObject({
        automationRules: [{ id: ruleId, name: 'Por alias', enabled: true, byCondition: true, byAction: false }],
      });
      await w.as(w.http.delete(`/v1/topics/${topicId}`), admin).expect(204);
      expect(await ruleOf(w.productA, ruleId)).toMatchObject({ enabled: false, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] } });
    });

    it('pauses once a rule that names both the deleted topic and an alias of it, and drops both conditions', async () => {
      const groupId = await create();
      const aliasId = await aliasOf(groupId, w.productA, 'Billing');
      const topicId = (await read(groupId)).aliases[0]?.topicId as string;
      const body = ruleOn(aliasId);
      const ruleId = await createRule(w.productA, { ...body, conditions: { all: [...body.conditions.all, { field: 'TOPIC', operator: 'IS', value: topicId }], any: [] } });
      const admin = await world.productAdminOf(w.productA);
      expect((await w.as(w.http.get(`/v1/topics/${topicId}/usages`), admin).expect(200)).body).toMatchObject({
        automationRules: [{ id: ruleId, enabled: true, byCondition: true, byAction: false }],
      });
      await w.as(w.http.delete(`/v1/topics/${topicId}`), admin).expect(204);
      expect(await ruleOf(w.productA, ruleId)).toMatchObject({ enabled: false, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] } });
      expect(await w.connection.collection('outbox').countDocuments({ type: 'automations.rule-disabled', aggregateId: toBinary(ruleId) })).toBe(1);
    });
  });
});
