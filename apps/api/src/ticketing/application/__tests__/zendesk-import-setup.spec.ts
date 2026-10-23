import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryZendeskImportConnectionRepository } from '../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { InMemoryZendeskImportSetupRepository } from '../../../../test/in-memory/in-memory-zendesk-import-setup.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { ZendeskImportConnection } from '../../domain/zendesk-import-connection.js';
import { ZENDESK_IMPORT_SETUP_CHANGED, ZendeskImportSetup } from '../../domain/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../../domain/zendesk-import-setup.js';
import {
  InvalidZendeskImportSetupError,
  ZendeskImportFinishedError,
  ZendeskImportSetupIncompleteError,
  ZendeskImportSetupRefusedError,
} from '../../domain/zendesk-import.errors.js';
import type { ProductIntake, ProductIntakeDirectory } from '../ports/product-intake.directory.js';
import { ExportZendeskImportSetup, GetZendeskImportSetup, GetZendeskImportTargets, SaveZendeskImportSetup, zendeskMappingFileOf } from '../zendesk-import-setup.js';
import type { ZendeskImportTarget } from '../ports/zendesk-import-target.directory.js';
import type { SaveZendeskImportSetupCommand, ZendeskImportSetupDeps, ZendeskMappingFile } from '../zendesk-import-setup.js';
import type { ZendeskImportSetupSection } from '../../domain/zendesk-import.errors.js';

const ADMIN_ID = '00000000-0000-7000-8000-0000000000e1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-0000000000e2', tenantAdmin: false, memberships: [{ productId: '0192f0a0-0000-7000-8000-000000000001', role: 'PRODUCT_ADMIN' }] };
const PRODUCT = '0192f0a0-0000-7000-8000-000000000001';
const OTHER_PRODUCT = '0192f0a0-0000-7000-8000-000000000011';
const TEAM = '0192f0a0-0000-7000-8000-000000000002';
const STATUS = '0192f0a0-0000-7000-8000-000000000003';
const MAILBOX = 'support@acme.example';

/** What the other contexts answer about the products, teams, mailboxes and statuses a mapping names. */
class FakeCatalog implements ProductIntakeDirectory {
  readonly ready = new Set([PRODUCT, OTHER_PRODUCT]);
  readonly mailboxes = new Set([`${PRODUCT}:${MAILBOX}`]);
  readonly teams = new Set([`${PRODUCT}:${TEAM}`]);
  readonly statuses = new Set([`${OTHER_PRODUCT}:${STATUS}`]);

  intakeFor(productId: string): Promise<Option<ProductIntake>> {
    return Promise.resolve(this.ready.has(productId) ? Some({ productId, prefix: 'IBU', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }) : None);
  }
  isConnectedMailboxOf(productId: string, address: string): Promise<boolean> {
    return Promise.resolve(this.mailboxes.has(`${productId}:${address.toLowerCase()}`));
  }
  isTeamOf(productId: string, teamId: string): Promise<boolean> {
    return Promise.resolve(this.teams.has(`${productId}:${teamId}`));
  }
  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    return Promise.resolve(this.statuses.has(`${productId}:${statusId}`) ? Some('ON_HOLD') : None);
  }
}

const mapping = (overrides: Partial<ZendeskImportMapping> = {}): ZendeskImportMapping => ({
  brands: { '3601': { productId: PRODUCT, mailboxAddress: MAILBOX }, '3602': { productId: OTHER_PRODUCT, mailboxAddress: 'Support@Acme.example' } },
  groups: { '3701': TEAM },
  customStatuses: { '3801': STATUS },
  priorities: {},
  ...overrides,
});

/** ADR-0079 §3: the organization administrator keeps the mapping of the import, checked against Tasuke, and moves it to and from the command's file. */
describe('the setup of the Zendesk import', () => {
  let clock: FakeClock;
  let setups: InMemoryZendeskImportSetupRepository;
  let connections: InMemoryZendeskImportConnectionRepository;
  let catalog: FakeCatalog;
  let shapeChecked: ZendeskMappingFile[];
  let shapeRefuses: ZendeskImportSetupSection | undefined;
  let deps: ZendeskImportSetupDeps;

  const save = (overrides: Partial<SaveZendeskImportSetupCommand> = {}) => new SaveZendeskImportSetup(deps).execute({ actor: admin, mapping: mapping(), source: 'EDITOR', ...overrides });

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
    setups = new InMemoryZendeskImportSetupRepository();
    connections = new InMemoryZendeskImportConnectionRepository();
    catalog = new FakeCatalog();
    catalog.mailboxes.add(`${OTHER_PRODUCT}:${MAILBOX}`);
    shapeChecked = [];
    shapeRefuses = undefined;
    const mappingShape = {
      check: (file: ZendeskMappingFile) => {
        shapeChecked.push(file);
        return shapeRefuses === undefined ? Ok(undefined) : Err(new InvalidZendeskImportSetupError(shapeRefuses));
      },
    };
    deps = { setups, connections, products: catalog, teams: catalog, mailboxes: catalog, statuses: catalog, mappingShape, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
  });

  it('saves a mapping Tasuke accepts and answers it with whether a run can start, recording the change', async () => {
    const view = expectOk(await save({ correlationId: 'corr-1' }));

    expect(view).toEqual({ mapping: mapping(), updatedAt: clock.now(), finishedAt: null, complete: true });
    expect(setups.outbox.map((event) => [event.type, event.payload, event.correlationId])).toEqual([[ZENDESK_IMPORT_SETUP_CHANGED, { setupId: setups.stored()?.id, source: 'EDITOR' }, 'corr-1']]);
    expect(expectOk(await new GetZendeskImportSetup(setups).execute({ actor: admin }))).toEqual(view);
  });

  it('replaces the mapping of a second save whole, from the command\'s file', async () => {
    expectOk(await save());
    clock.advance({ minutes: 5 });

    const view = expectOk(await save({ mapping: mapping({ groups: {}, customStatuses: {} }), source: 'FILE' }));

    expect(view.mapping.groups).toEqual({});
    expect(view.updatedAt).toEqual(clock.now());
    expect(setups.outbox.map((event) => event.payload['source'])).toEqual(['EDITOR', 'FILE']);
  });

  it.each([
    ['a product that takes no tickets', () => mapping({ brands: { '1': { productId: '0192f0a0-0000-7000-8000-0000000000ff', mailboxAddress: MAILBOX } } }), 'brands', 'PRODUCT_NOT_READY'],
    ['a mailbox that is not connected to that product', () => mapping({ brands: { '1': { productId: PRODUCT, mailboxAddress: 'other@acme.example' } } }), 'brands', 'MAILBOX_NOT_CONNECTED'],
    ['a team of none of the mapped products', () => mapping({ brands: { '1': { productId: OTHER_PRODUCT, mailboxAddress: MAILBOX } } }), 'groups', 'TEAM_NOT_OF_PRODUCT'],
    ['a status of none of the mapped products', () => mapping({ brands: { '1': { productId: PRODUCT, mailboxAddress: MAILBOX } }, groups: {} }), 'customStatuses', 'STATUS_NOT_OF_PRODUCT'],
  ] as const)('refuses %s, naming the section and the reason, and keeps nothing', async (_, refused, field, reason) => {
    const error = expectErr(await save({ mapping: refused() }), ZendeskImportSetupRefusedError);

    expect(error.problemField).toEqual({ field, reason });
    expect(setups.stored()).toBeUndefined();
    expect(setups.outbox).toEqual([]);
  });

  it('checks the mapping with the shape a run reads it with (the command\'s file), so a saved mapping never fails at run time', async () => {
    expectOk(await save());

    expect(shapeChecked).toEqual([zendeskMappingFileOf(mapping())]);
  });

  it('refuses a mapping the run would refuse, naming its section, and keeps nothing', async () => {
    shapeRefuses = 'brands';

    expect(expectErr(await save(), InvalidZendeskImportSetupError).problemField).toEqual({ field: 'brands' });
    expect(setups.stored()).toBeUndefined();
    expect(setups.outbox).toEqual([]);
  });

  it('refuses a shape the model does not take before asking anything of Tasuke', async () => {
    expectErr(await save({ mapping: mapping({ groups: { '3701': 'tier-1' } }) }), InvalidZendeskImportSetupError);
  });

  it.each([
    ['a product administrator', productAdmin],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } as const],
  ])('answers 403 to %s for every use case', async (_, actor) => {
    expectErr(await save({ actor }), InsufficientRoleError);
    expectErr(await new GetZendeskImportSetup(setups).execute({ actor }), InsufficientRoleError);
    expectErr(await new ExportZendeskImportSetup(setups).execute({ actor }), InsufficientRoleError);
  });

  it('exports the saved mapping in the command\'s format, leaving out empty sections', async () => {
    expectErr(await new ExportZendeskImportSetup(setups).execute({ actor: admin }), ZendeskImportSetupIncompleteError);
    expectOk(await save({ mapping: mapping({ groups: {}, customStatuses: {}, priorities: { low: 'NORMAL' } }) }));

    expect(expectOk(await new ExportZendeskImportSetup(setups).execute({ actor: admin }))).toEqual({ brands: mapping().brands, priorities: { low: 'NORMAL' } });
    expect(zendeskMappingFileOf(mapping())).toEqual({ brands: mapping().brands, groups: { '3701': TEAM }, customStatuses: { '3801': STATUS } });
  });

  // P4 review: a setup without a brand (the empty one a finish leaves when none was saved) is no file a run can start from.
  it('refuses to export a setup without a brand as incomplete', async () => {
    const empty = expectOk(ZendeskImportSetup.define(mapping({ brands: {}, groups: {}, customStatuses: {} }), 'EDITOR', deps.contexts.create({ actor: admin })));
    expectOk(await setups.save(empty));

    expectErr(await new ExportZendeskImportSetup(setups).execute({ actor: admin }), ZendeskImportSetupIncompleteError);
  });

  describe('once the migration finished (ADR-0079 §7)', () => {
    const contexts = () => deps.contexts.create({ actor: admin });
    const finished = async (): Promise<void> => {
      const setup = expectOk(ZendeskImportSetup.define(mapping(), 'EDITOR', contexts()));
      setup.finish(contexts());
      expectOk(await setups.save(setup));
    };

    it('refuses to change the mapping while the organization did not connect again', async () => {
      await finished();

      expectErr(await save(), ZendeskImportFinishedError);
      expect(expectOk(await new GetZendeskImportSetup(setups).execute({ actor: admin }))?.finishedAt).toEqual(clock.now());
    });

    // P4 review: the boundary. A connection made at the very instant the migration finished is the one the finish deleted, not a new one.
    it.each([
      ['at the instant it finished', 0, 'finished'],
      ['a millisecond after it finished', 1, 'open'],
    ] as const)('treats a connection made %s as %s', async (_, afterMs, expected) => {
      await finished();
      clock.advance({ milliseconds: afterMs });
      const connection = expectOk(ZendeskImportConnection.connect({ subdomain: 'acme', email: 'admin@acme.example', token: 'sealed' as SealedSecret, requestsPerMinute: undefined, testedAt: clock.now() }, contexts()));
      expectOk(await connections.save(connection));

      if (expected === 'finished') expectErr(await save(), ZendeskImportFinishedError);
      else expect(expectOk(await save()).finishedAt).toBeNull();
    });

    it('opens it again when the organization connected after it finished', async () => {
      await finished();
      clock.advance({ minutes: 24 * 60 });
      const connection = expectOk(ZendeskImportConnection.connect({ subdomain: 'acme', email: 'admin@acme.example', token: 'sealed' as SealedSecret, requestsPerMinute: undefined, testedAt: clock.now() }, contexts()));
      expectOk(await connections.save(connection));

      expect(expectOk(await save()).finishedAt).toBeNull();
    });
  });
});

/** P5 review: the organization administrator maps to products, teams and statuses without a role in any product (ADR-0038 keeps those reads to members). */
describe('GetZendeskImportTargets', () => {
  const target = (name: string): ZendeskImportTarget => ({
    productId: PRODUCT,
    name,
    prefix: 'IBU',
    mailboxes: [MAILBOX],
    teams: [{ id: TEAM, name: 'Help desk' }],
    statuses: [{ id: STATUS, name: 'Waiting on vendor', category: 'ON_HOLD' }],
  });
  const directory = { targets: () => Promise.resolve([target('Zeta'), target('alpha'), target('Beta')]) };

  it('answers the products a mapping may name with their mailboxes, teams and statuses, sorted by name', async () => {
    const targets = expectOk(await new GetZendeskImportTargets(directory).execute({ actor: admin }));

    expect(targets.map((product) => product.name)).toEqual(['alpha', 'Beta', 'Zeta']);
    expect(targets[0]).toEqual(target('alpha'));
  });

  it.each([
    ['a product administrator', productAdmin],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } as const],
  ])('answers 403 to %s before reading anything', async (_, actor) => {
    let read = false;
    const watched = { targets: () => ((read = true), Promise.resolve([])) };

    expectErr(await new GetZendeskImportTargets(watched).execute({ actor }), InsufficientRoleError);
    expect(read).toBe(false);
  });
});
