import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeLinearAccessTokens, FakeLinearDirectory, FakeLinearProductCatalog, InMemoryLinearConnectionRepository, InMemoryLinearProductLinkRepository } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductMembership } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LinearConnection } from '../../domain/linear-connection.js';
import { LINEAR_PRODUCT_LINK_CHANGED, LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_UNLINKED } from '../../domain/linear-product-link.js';
import { LinearConnectionRevokedError, LinearNotConnectedError, LinearProductLinkInvalidError, LinearUnavailableError } from '../../domain/linear.errors.js';
import { ConfigureLinearProductLink, GetLinearProductLink, ListLinearProductLinks, UnlinkProductFromLinear } from '../linear-product-link.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ConfigureLinearProductLinkCommand } from '../linear-product-link.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const ARCHIVED = '00000000-0000-7000-8000-0000000000b3';
const TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const OTHER_TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f02';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const agent = (memberships: ProductMembership[], tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin, memberships, teamIds: [] });
const productAdmin = agent([{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }]);

/** ADR-0124 §1, §3, §4, §6: the product administrator links the product to a team of the connected workspace and configures how it syncs. */
describe('the Linear link of a product', () => {
  let links: InMemoryLinearProductLinkRepository;
  let catalog: FakeLinearProductCatalog;
  let tokens: FakeLinearAccessTokens;
  let directory: FakeLinearDirectory;
  let connections: InMemoryLinearConnectionRepository;
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const deps = () => ({ links, connections, catalog, accessTokens: tokens, directory, clock, contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()), unitOfWork: new InMemoryUnitOfWork() });
  /** The organization's connection is now to this workspace, and its access tokens are of it. */
  const connectTo = async (workspaceId: string): Promise<void> => {
    connections = new InMemoryLinearConnectionRepository();
    const sealed = (value: string) => value as SealedSecret;
    const connection = expectOk(
      LinearConnection.connect(
        { workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-27T12:00:00.000Z') } },
        new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: productAdmin }),
      ),
    );
    expectOk(await connections.save(connection));
    tokens.answer = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId });
  };
  const read = async () => expectOk(await new GetLinearProductLink(deps()).execute({ actor: productAdmin, productId: PRODUCT })).link;
  const configure = (overrides: Partial<ConfigureLinearProductLinkCommand> = {}) =>
    new ConfigureLinearProductLink(deps()).execute({
      actor: productAdmin,
      productId: PRODUCT,
      teamId: TEAM,
      projectId: 'project-1',
      commentMode: 'INTERNAL_NOTE',
      content: { publicMessages: false, internalNotes: false },
      statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED }],
      statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-started' }],
      ...overrides,
    });

  beforeEach(() => {
    links = new InMemoryLinearProductLinkRepository();
    catalog = new FakeLinearProductCatalog().withProduct(PRODUCT, [OPEN, SOLVED]).withProduct(OTHER_PRODUCT, [OPEN]);
    tokens = new FakeLinearAccessTokens();
    connections = new InMemoryLinearConnectionRepository();
    directory = new FakeLinearDirectory().withTeams([
      { id: TEAM, name: 'Engineering', key: 'ENG', projects: [{ id: 'project-1', name: 'Platform' }], states: [{ id: 'state-started', name: 'In Progress', type: 'started', position: 2 }, { id: 'state-done', name: 'Done', type: 'completed', position: 3 }] },
      { id: OTHER_TEAM, name: 'Design', key: 'DES', projects: [{ id: 'project-2', name: 'Brand' }], states: [{ id: 'state-other', name: 'Todo', type: 'unstarted', position: 1 }] },
    ]);
  });

  describe('ListLinearProductLinks (the organization page)', () => {
    const tenantAdmin = agent([], true);
    const list = (actor: ActorRef = tenantAdmin) => new ListLinearProductLinks(deps()).execute({ actor });

    it("lists each linked product's team, project and comment mode for the organization administrator, and whether it syncs with the current workspace", async () => {
      expect(expectOk(await list())).toEqual({ items: [] });
      await connectTo(WORKSPACE);
      expectOk(await configure());

      expect(expectOk(await list())).toEqual({
        items: [{ productId: PRODUCT, team: { id: TEAM, name: 'Engineering', key: 'ENG' }, project: { id: 'project-1', name: 'Platform' }, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false }],
      });
      await connectTo(OTHER_WORKSPACE);
      expect(expectOk(await list()).items[0]?.workspaceMismatch).toBe(true);
    });

    it('refuses anyone but the organization administrator, a product administrator included', async () => {
      expectErr(await list(productAdmin), InsufficientRoleError);
    });
  });

  it('answers that a product without a link is not linked', async () => {
    expect(expectOk(await new GetLinearProductLink(deps()).execute({ actor: productAdmin, productId: PRODUCT }))).toEqual({ link: null });
  });

  it('links the product, with the names Linear gave, after checking the team, the project, the states and the statuses', async () => {
    const view = expectOk(await configure());

    expect(view.settings).toEqual({
      workspaceId: WORKSPACE,
      team: { id: TEAM, name: 'Engineering', key: 'ENG' },
      project: { id: 'project-1', name: 'Platform' },
      commentMode: 'INTERNAL_NOTE',
      content: { publicMessages: false, internalNotes: false },
      statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED }],
      statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-started' }],
    });
    expect(view).toMatchObject({ productId: PRODUCT, linkedBy: ADMIN, linkedAt: clock.now(), workspaceMismatch: false });
    expect(links.outbox.map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED]);
    // By id, never through the lists: a valid team, project or state past the lists' cap is never refused.
    expect(directory.lookups.map((lookup) => lookup.kind)).toEqual(['findTeam', 'findProject', 'findStates']);
    expect(expectOk(await new GetLinearProductLink(deps()).execute({ actor: productAdmin, productId: PRODUCT })).link).toEqual(view);
  });

  it('changes a linked product in place, and writes nothing for the same settings', async () => {
    expectOk(await configure());

    const changed = expectOk(await configure({ teamId: OTHER_TEAM, projectId: null, commentMode: 'PUBLIC_REPLY', content: { publicMessages: true, internalNotes: true }, statusesFromLinear: [], statusesToLinear: [] }));
    expectOk(await configure({ teamId: OTHER_TEAM, projectId: null, commentMode: 'PUBLIC_REPLY', content: { publicMessages: true, internalNotes: true }, statusesFromLinear: [], statusesToLinear: [] }));

    expect(changed.settings).toMatchObject({ team: { id: OTHER_TEAM, name: 'Design', key: 'DES' }, project: null, commentMode: 'PUBLIC_REPLY' });
    expect(links.stored()).toHaveLength(1);
    expect(links.outbox.map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_LINK_CHANGED]);
  });

  it('asks Linear for no states when neither table names one', async () => {
    expectOk(await configure({ projectId: null, statusesFromLinear: [], statusesToLinear: [] }));

    expect(directory.lookups.map((lookup) => lookup.kind)).toEqual(['findTeam']);
  });

  it('links a team, project and states the lists of Linear would not reach', async () => {
    directory.teamsAnswer = { kind: 'TOO_MANY' };
    directory.projects.set(TEAM, { kind: 'TOO_MANY' });
    directory.states.set(TEAM, { kind: 'TOO_MANY' });

    expectOk(await configure());
    expect(links.stored()).toHaveLength(1);
  });

  it('keeps the Tasuke status ids in canonical form, whatever letter case they were sent in', async () => {
    const view = expectOk(await configure({ statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED.toUpperCase() }], statusesToLinear: [{ statusId: OPEN.toUpperCase(), linearStateId: 'state-started' }] }));

    expect(view.settings.statusesFromLinear).toEqual([{ linearStateId: 'state-done', statusId: SOLVED }]);
    expect(links.stored()[0]?.settings.statusesToLinear).toEqual([{ statusId: OPEN, linearStateId: 'state-started' }]);
  });

  it('asks Linear for a state named in both tables once', async () => {
    const asked: string[][] = [];
    const findStates = directory.findStates.bind(directory);
    directory.findStates = (accessToken, teamId, stateIds) => {
      asked.push([...stateIds]);
      return findStates(accessToken, teamId, stateIds);
    };

    expectOk(await configure({ statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED }], statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-done' }] }));

    expect(asked).toEqual([['state-done']]);
  });

  it.each<[string, Partial<ConfigureLinearProductLinkCommand>, string]>([
    ['a team of no connected workspace', { teamId: '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f99' }, 'TEAM_NOT_FOUND'],
    ["a project of another team", { projectId: 'project-2' }, 'PROJECT_NOT_IN_TEAM'],
    ["a state of another team, Linear to Tasuke", { statusesFromLinear: [{ linearStateId: 'state-other', statusId: SOLVED }] }, 'STATE_NOT_IN_TEAM'],
    ["a state of another team, Tasuke to Linear", { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-other' }] }, 'STATE_NOT_IN_TEAM'],
    ['an archived or foreign status', { statusesFromLinear: [{ linearStateId: 'state-done', statusId: ARCHIVED }] }, 'STATUS_NOT_IN_PRODUCT'],
    ['a status of another product, Tasuke to Linear', { statusesToLinear: [{ statusId: ARCHIVED, linearStateId: 'state-done' }] }, 'STATUS_NOT_IN_PRODUCT'],
    ['a team id that is no Linear id', { teamId: 'team; drop' }, 'INVALID_SETTINGS'],
    ['a state mapped twice', { statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED }, { linearStateId: 'state-done', statusId: OPEN }] }, 'INVALID_SETTINGS'],
    ['a status mapped twice, in two letter cases', { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-started' }, { statusId: OPEN.toUpperCase(), linearStateId: 'state-done' }] }, 'INVALID_SETTINGS'],
  ])('refuses %s and writes nothing', async (_, overrides, reason) => {
    expect(expectErr(await configure(overrides), LinearProductLinkInvalidError).reason).toBe(reason);
    expect(links.stored()).toEqual([]);
    expect(links.outbox).toEqual([]);
  });

  it('asks Linear nothing for settings whose ids are malformed', async () => {
    expectErr(await configure({ teamId: 'team; drop' }), LinearProductLinkInvalidError);

    expect(tokens.asked).toEqual([]);
    expect(directory.lookups).toEqual([]);
  });

  it('refuses to link while the organization has no working connection, or Linear is unavailable', async () => {
    tokens.answer = Err(new LinearNotConnectedError());
    expectErr(await configure(), LinearNotConnectedError);

    tokens.answer = Err(new LinearConnectionRevokedError());
    expectErr(await configure(), LinearConnectionRevokedError);

    tokens = new FakeLinearAccessTokens();
    directory.teamsAnswer = { kind: 'UNAVAILABLE' };
    expectErr(await configure(), LinearUnavailableError);
    expect(links.stored()).toEqual([]);
  });

  it.each<[string, (directory: FakeLinearDirectory) => void]>([
    ['the projects', (d) => d.projects.set(TEAM, { kind: 'UNAVAILABLE' })],
    ['the workflow states', (d) => d.states.set(TEAM, { kind: 'UNAVAILABLE' })],
  ])('writes nothing when Linear cannot be asked for %s', async (_, outage) => {
    outage(directory);

    expectErr(await configure(), LinearUnavailableError);
    expect(links.stored()).toEqual([]);
    expect(links.outbox).toEqual([]);
  });

  it('answers a concurrent write of the link as a concurrency error, keeping the one that won', async () => {
    expectOk(await configure());
    links.beforeNextWrite = () => {
      const [stored] = links.stored();
      if (stored !== undefined) links.overwrite({ ...stored, version: stored.version + 1 });
    };

    expectErr(await configure({ commentMode: 'PUBLIC_REPLY' }), ConcurrencyError);
    expect(links.stored()[0]?.settings.commentMode).toBe('INTERNAL_NOTE');
    expect(links.outbox.map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED]);
  });

  it("flags a link to another workspace than the organization's current connection, and saving it again checks it against the current one", async () => {
    await connectTo(WORKSPACE);
    expectOk(await configure());
    expect((await read())?.workspaceMismatch).toBe(false);

    await connectTo(OTHER_WORKSPACE);
    expect((await read())?.workspaceMismatch).toBe(true);

    const saved = expectOk(await configure());
    expect(saved).toMatchObject({ workspaceMismatch: false, settings: { workspaceId: OTHER_WORKSPACE } });
    expect((await read())?.workspaceMismatch).toBe(false);
    expect(links.outbox.map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_LINK_CHANGED]);

    await connectTo(WORKSPACE);
    directory.withTeams([]);
    expect(expectErr(await configure(), LinearProductLinkInvalidError).reason).toBe('TEAM_NOT_FOUND');
    expect(links.stored()[0]?.settings.workspaceId).toBe(OTHER_WORKSPACE);
  });

  it('does not flag a link while the organization has no connection', async () => {
    expectOk(await configure());

    expect((await read())?.workspaceMismatch).toBe(false);
  });

  it.each([
    ['the organization administrator without a role in the product', agent([], true)],
    ['a supervisor of the product', agent([{ productId: PRODUCT, role: 'SUPERVISOR' }])],
    ['the administrator of another product', agent([{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }])],
  ])('refuses %s on every use case, before asking Linear', async (_, actor) => {
    expectErr(await new GetLinearProductLink(deps()).execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError);
    expectErr(await configure({ actor }), ProductAdministrationNotAllowedError);
    expectErr(await new UnlinkProductFromLinear(deps()).execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError);
    expect(tokens.asked).toEqual([]);
  });

  it('answers a product the organization does not have as not found, and a product id that is no id as not allowed', async () => {
    const ghost = '00000000-0000-7000-8000-0000000000a9';
    const ghostAdmin = agent([{ productId: ghost, role: 'PRODUCT_ADMIN' }]);
    expectErr(await new GetLinearProductLink(deps()).execute({ actor: ghostAdmin, productId: ghost }), ProductNotFoundError);
    expectErr(await configure({ actor: ghostAdmin, productId: ghost }), ProductNotFoundError);

    expectErr(await new GetLinearProductLink(deps()).execute({ actor: productAdmin, productId: 'not-an-id' }), ProductAdministrationNotAllowedError);
  });

  it('finds the product by an id in any letter case', async () => {
    expectOk(await configure({ productId: PRODUCT.toUpperCase() }));

    expect(expectOk(await new GetLinearProductLink(deps()).execute({ actor: productAdmin, productId: PRODUCT })).link?.productId).toBe(PRODUCT);
  });

  it('unlinks the product, and unlinking again changes nothing', async () => {
    expectOk(await configure());

    expectOk(await new UnlinkProductFromLinear(deps()).execute({ actor: productAdmin, productId: PRODUCT }));
    expectOk(await new UnlinkProductFromLinear(deps()).execute({ actor: productAdmin, productId: PRODUCT }));

    expect(links.stored()).toEqual([]);
    expect(links.outbox.map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_UNLINKED]);
  });
});
