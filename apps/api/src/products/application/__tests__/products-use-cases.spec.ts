import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAgentProductAccess, FakeProductOwnerGrant, FakeTeamTicketOwnership } from '../../../../test/fakes/fake-products-ports.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { InvalidProductDataError, ProductAdministrationNotAllowedError, ProductNotFoundError, ProductOwnerUnavailableError, ProductPrefixTakenError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { ProductRepository } from '../../domain/product.repository.js';
import {
  HelpDeskAlreadyExistsError,
  InvalidTeamDataError,
  MemberNotInProductError,
  TeamMemberAlreadyExistsError,
  TeamMemberNotFoundError,
  TeamNotFoundError,
  TeamOwnsTicketsError,
} from '../../domain/team.errors.js';
import { Team } from '../../domain/team.js';
import { AddTeamMember } from '../add-team-member.js';
import { ChangeTeamLevel } from '../change-team-level.js';
import { CreateProduct } from '../create-product.js';
import { CreateTeam } from '../create-team.js';
import { ProductCreationPolicy } from '../product-creation.policy.js';
import { RemoveTeamMember } from '../remove-team-member.js';
import { TeamAdministrationPolicy } from '../team-administration.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PLATFORM_ADMIN_ID = '00000000-0000-7000-8000-00000000ad01';
const PRODUCT_ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';

describe('products use cases (ADR-0017, ADR-0019, ADR-0025)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryStatusCatalogRepository;
  let workflows: InMemoryWorkflowRepository;
  let teams: InMemoryTeamRepository;
  let access: FakeAgentProductAccess;
  let ownership: FakeTeamTicketOwnership;
  let owners: FakeProductOwnerGrant;
  let contexts: DomainContextFactory;
  let createProduct: CreateProduct;
  let createTeam: CreateTeam;
  let changeLevel: ChangeTeamLevel;
  let addMember: AddTeamMember;
  let removeMember: RemoveTeamMember;
  let tenantAdmin: ActorRef;
  let productId: string;
  let productAdmin: ActorRef;

  const adminOf = (id: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PRODUCT_ADMIN_ID, tenantAdmin: false, memberships: [{ productId: id, role: 'PRODUCT_ADMIN' }], teamIds: [] });
  const events = () => [...products.outbox, ...teams.outbox].map((e) => e.type);

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    access = new FakeAgentProductAccess();
    ownership = new FakeTeamTicketOwnership();
    owners = new FakeProductOwnerGrant();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const uow = new InMemoryUnitOfWork();
    const teamPolicy = new TeamAdministrationPolicy();
    catalogs = new InMemoryStatusCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    createProduct = new CreateProduct(products, catalogs, workflows, teams, owners, new ProductCreationPolicy(), uow, contexts);
    createTeam = new CreateTeam(products, teams, teamPolicy, uow, contexts);
    changeLevel = new ChangeTeamLevel(teams, ownership, teamPolicy, uow, contexts);
    addMember = new AddTeamMember(teams, access, teamPolicy, uow, contexts);
    removeMember = new RemoveTeamMember(teams, teamPolicy, uow, contexts);
    tenantAdmin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PLATFORM_ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
    // A bare product (no seeds, no help desk): the team rules below start from a product without teams. CreateProduct has its own tests.
    const bare = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: tenantAdmin })));
    expectOk(await products.save(bare));
    productId = bare.id;
    productAdmin = adminOf(productId);
    products.outbox.length = 0;
  });
  const aTeam = async (level: number, name = `Team ${level}`) => expectOk(await createTeam.execute({ actor: productAdmin, productId, name, level })).teamId;

  describe('CreateProduct (ADR-0017, ADR-0018)', () => {
    it('creates the product with its event, stamped with the acting platform admin', async () => {
      const created = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }));
      expect((await products.findById(created.productId)).unwrap().toSnapshot()).toMatchObject({ name: 'Finance', prefix: 'FIN', active: true, version: 1 });
      expect(products.outbox.map((e) => [e.type, e.aggregateId, e.actor])).toEqual([['products.product-created', created.productId, { type: 'AGENT', id: PLATFORM_ADMIN_ID }]]);
    });

    // ADR-0020: a new product is usable at once; configuring it is an adjustment, not a prerequisite.
    it('seeds the eight statuses with the default NEW one and the default workflow version 1, with their events, stamped with the acting platform admin', async () => {
      const { productId: id } = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }));
      const catalog = (await catalogs.findByProduct(id)).unwrap().toSnapshot();
      expect(catalog.statuses.map((s) => [s.name, s.category, s.syncRole])).toEqual([
        ['Nuevo', 'NEW', null],
        ['En progreso', 'OPEN', 'REOPEN'], // ADR-0035: where a customer message reopens a solved ticket
        ['Pendiente de comunicar', 'OPEN', 'PENDING_COMMUNICATION'],
        ['Esperando cliente', 'WAITING_CUSTOMER', null],
        ['En revisión interna', 'ON_HOLD', 'INTERNAL_REVIEW'],
        ['Resuelto', 'SOLVED', null],
        ['Cerrado', 'CLOSED', null],
        ['Información solicitada', 'OPEN', 'INFORMATION_REQUESTED'], // ADR-0125 §4: another team asked the help desk something
      ]);
      expect(catalog.defaultNewStatusId).toBe(catalog.statuses[0]!.id);
      const workflow = (await workflows.findCurrent(id)).unwrap().toSnapshot();
      expect(workflow.number).toBe(1);
      expect(workflow.transitions).toHaveLength(13);
      expect([...catalogs.outbox, ...workflows.outbox].map((e) => [e.type, e.actor])).toEqual([
        ['products.status-catalog-seeded', { type: 'AGENT', id: PLATFORM_ADMIN_ID }],
        ['products.workflow-version-published', { type: 'AGENT', id: PLATFORM_ADMIN_ID }],
      ]);
    });

    // ADR-0058 §8: a new product is born with its SLA on, the default targets and hours, in the zone its creator chose.
    it('seeds the SLA on with the defaults in the zone the creator chose', async () => {
      const { productId: id } = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'Europe/Madrid' }));
      const sla = (await products.findById(id)).unwrap().toSnapshot().sla;
      expect(sla).toMatchObject({ enabled: true, pauseOnHold: false, calendar: { timeZone: 'Europe/Madrid', holidays: [] }, levelTargets: [] });
      expect(sla?.customerTargets.URGENT).toEqual({ firstResponseMinutes: 60, resolutionMinutes: 480 });
    });

    it('refuses an unknown zone, writing nothing, not even the seeds', async () => {
      products.outbox.length = 0;
      const refused = expectErr(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'Mars/Olympus_Mons' }), InvalidProductDataError);
      expect(refused.field).toBe('timeZone');
      expect([products.outbox, catalogs.outbox, workflows.outbox, teams.outbox]).toEqual([[], [], [], []]);
    });

    it('seeds every product on its own: statuses and workflow are never shared', async () => {
      const first = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' })).productId;
      const other = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' })).productId;
      const [a, b] = [(await catalogs.findByProduct(first)).unwrap().toSnapshot(), (await catalogs.findByProduct(other)).unwrap().toSnapshot()];
      expect(a.statuses.map((s) => s.id).filter((id) => b.statuses.some((s) => s.id === id))).toEqual([]);
      expect((await workflows.findCurrent(other)).unwrap().productId).toBe(other);
    });

    it('rejects a taken prefix and invalid data, writing nothing, not even the seeds', async () => {
      products.outbox.length = 0;
      catalogs.outbox.length = 0;
      workflows.outbox.length = 0;
      expectErr(await createProduct.execute({ actor: tenantAdmin, name: 'Another', prefix: 'IBU', timeZone: 'America/Santiago' }), ProductPrefixTakenError);
      expectErr(await createProduct.execute({ actor: tenantAdmin, name: 'Triage', prefix: 'TRI', timeZone: 'America/Santiago' }), InvalidProductDataError);
      expectErr(await createProduct.execute({ actor: tenantAdmin, name: '', prefix: 'OK', timeZone: 'America/Santiago' }), InvalidProductDataError);
      expect([products.outbox, catalogs.outbox, workflows.outbox]).toEqual([[], [], []]);
    });

    // ADR-0030 section 4: whoever creates a product can run it at once, so an organization of one person can operate.
    it('seeds the level-1 «Mesa de ayuda» team with the creator as its member, and makes the creator PRODUCT_ADMIN of the product', async () => {
      teams.outbox.length = 0;
      const { productId: id } = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }));
      expect((await teams.findHelpDesk(id)).unwrap().toSnapshot()).toMatchObject({ productId: id, name: 'Mesa de ayuda', level: 1, members: [PLATFORM_ADMIN_ID] });
      expect(owners.grants).toEqual([{ agentId: PLATFORM_ADMIN_ID, productId: id }]);
      expect(teams.outbox.map((e) => [e.type, e.actor])).toEqual([
        ['products.team-created', { type: 'AGENT', id: PLATFORM_ADMIN_ID }],
        ['products.team-member-added', { type: 'AGENT', id: PLATFORM_ADMIN_ID }],
      ]);
    });

    it('seeds the help desk without the creator when the request opts out of the owner membership', async () => {
      const { productId: id } = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', ownerMembership: false, timeZone: 'America/Santiago' }));
      expect((await teams.findHelpDesk(id)).unwrap().toSnapshot()).toMatchObject({ name: 'Mesa de ayuda', level: 1, members: [] });
      expect(owners.grants).toEqual([]);
    });

    it('fails with ProductOwnerUnavailableError when the creator can no longer become the owner (deactivated meanwhile)', async () => {
      owners.unavailable = true;
      expectErr(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }), ProductOwnerUnavailableError);
    });

    describe('a ConcurrencyError re-runs the whole unit of work, up to three attempts', () => {
      /**
       * The real in-memory repository, except that its first `conflicts` saves lose to a rival writer: before anything else is written. Each lost save answers
       * an error of its own (kept in `errors`, in order), so a test can tell which attempt's error the use case reported.
       */
      const conflictingProducts = (conflicts: number): { repository: ProductRepository; attempts: () => number; errors: readonly ConcurrencyError[] } => {
        let attempts = 0;
        const errors: ConcurrencyError[] = [];
        const repository = Object.assign(Object.create(products) as ProductRepository, {
          save: (product: Product) => {
            attempts += 1;
            if (attempts > conflicts) return products.save(product);
            const error = new ConcurrencyError('Product', product.id);
            errors.push(error);
            return Promise.resolve(Err(error));
          },
        });
        return { repository, attempts: () => attempts, errors };
      };
      const createWith = (repository: ProductRepository) =>
        new CreateProduct(repository, catalogs, workflows, teams, owners, new ProductCreationPolicy(), new InMemoryUnitOfWork(), contexts);

      it.each([1, 2])('creates the product when %i conflict(s) clear before the limit', async (conflicts) => {
        const { repository, attempts } = conflictingProducts(conflicts);
        const { productId: id } = expectOk(await createWith(repository).execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }));
        expect(attempts()).toBe(conflicts + 1);
        expect((await teams.findHelpDesk(id)).isSome()).toBe(true);
        expect(owners.grants).toEqual([{ agentId: PLATFORM_ADMIN_ID, productId: id }]);
      });

      it("fails with the last attempt's ConcurrencyError after three attempts, writing nothing", async () => {
        const { repository, attempts, errors } = conflictingProducts(Number.POSITIVE_INFINITY);
        products.outbox.length = 0;
        teams.outbox.length = 0;
        const error = expectErr(await createWith(repository).execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }), ConcurrencyError);
        expect(attempts()).toBe(3);
        expect(errors).toHaveLength(3);
        expect(error).toBe(errors[2]); // the last one, as the use case documents; not the first
        expect(error).not.toBe(errors[0]);
        expect([products.outbox, catalogs.outbox, workflows.outbox, teams.outbox]).toEqual([[], [], [], []]);
        expect(owners.grants).toEqual([]);
      });

      it('does not re-run on any other error', async () => {
        owners.unavailable = true;
        const { repository, attempts } = conflictingProducts(0);
        expectErr(await createWith(repository).execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }), ProductOwnerUnavailableError);
        expect(attempts()).toBe(1);
      });
    });

    it.each([
      ['a PRODUCT_ADMIN', adminOf('00000000-0000-7000-8000-0000000000aa')],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000aa', apiKeyId: 'k', scopes: ['tickets:read'] } satisfies ActorRef],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' } satisfies ActorRef],
    ])('rejects %s, writing nothing', async (_, actor) => {
      products.outbox.length = 0;
      expectErr(await createProduct.execute({ actor, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' }), ProductAdministrationNotAllowedError);
      expect(products.outbox).toEqual([]);
    });
  });

  describe('CreateTeam (ADR-0019, ADR-0025)', () => {
    it('creates the help desk and a specialist team with their events', async () => {
      const helpDesk = await aTeam(1, 'Help desk');
      const onboarding = await aTeam(2, 'Onboarding');
      expect((await teams.findById(helpDesk)).unwrap().toSnapshot()).toMatchObject({ productId, name: 'Help desk', level: 1, members: [] });
      expect((await teams.findById(onboarding)).unwrap().toSnapshot().level).toBe(2);
      expect(events()).toEqual(['products.team-created', 'products.team-created']);
      expect(teams.outbox[0]).toMatchObject({ actor: { type: 'AGENT', id: PRODUCT_ADMIN_ID }, productId });
    });

    it('rejects a second level-1 team with HelpDeskAlreadyExistsError and writes nothing', async () => {
      await aTeam(1);
      teams.outbox.length = 0;
      const save = vi.spyOn(teams, 'save');
      expectErr(await createTeam.execute({ actor: productAdmin, productId, name: 'Another help desk', level: 1 }), HelpDeskAlreadyExistsError);
      expect(save).not.toHaveBeenCalled(); // refused by the rule itself, before any write (the repository's unique index only backs it under a race)
      expect(teams.outbox).toEqual([]);
    });

    // The use case's own check is the fast path; under a race two requests both pass it and the unique index refuses the
    // second write. The use case must hand that refusal back as the same typed error, and the failed save leaves nothing.
    it('hands back the refusal of the repository when a concurrent writer won after the check passed, writing nothing', async () => {
      await aTeam(1);
      teams.outbox.length = 0;
      vi.spyOn(teams, 'findHelpDesk').mockResolvedValue(None); // what the loser saw before the winner committed
      expectErr(await createTeam.execute({ actor: productAdmin, productId, name: 'Rival', level: 1 }), HelpDeskAlreadyExistsError);
      expect(teams.outbox).toEqual([]);
    });

    it('allows any number of teams at level 2 or higher', async () => {
      for (const level of [2, 2, 3, 3]) await aTeam(level);
      expect(teams.outbox).toHaveLength(4);
    });

    it('lets two products have a help desk each', async () => {
      const other = expectOk(await createProduct.execute({ actor: tenantAdmin, name: 'Finance', prefix: 'FIN', timeZone: 'America/Santiago' })).productId; // seeded with its own
      await aTeam(1);
      expect((await teams.findHelpDesk(other)).isSome()).toBe(true);
      expect((await teams.findHelpDesk(productId)).isSome()).toBe(true);
    });

    it('rejects an unknown product, and invalid data', async () => {
      const ghost = '00000000-0000-7000-8000-0000000000ee';
      expectErr(await createTeam.execute({ actor: adminOf(ghost), productId: ghost, name: 'T', level: 1 }), ProductNotFoundError);
      expectErr(await createTeam.execute({ actor: productAdmin, productId, name: ' ', level: 2 }), InvalidTeamDataError);
      expectErr(await createTeam.execute({ actor: productAdmin, productId, name: 'T', level: 0 }), InvalidTeamDataError);
      expect(teams.outbox).toEqual([]);
    });

    it.each([
      ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: PLATFORM_ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] } satisfies ActorRef],
      ['a SUPERVISOR', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: '', role: 'SUPERVISOR' }], teamIds: [] } satisfies ActorRef],
      ['a PRODUCT_ADMIN of another product', adminOf('00000000-0000-7000-8000-0000000000bb')],
    ])('rejects %s, writing nothing', async (_, actor) => {
      const withProduct = actor.type === 'AGENT' ? { ...actor, memberships: actor.memberships.map((m) => (m.productId === '' ? { ...m, productId } : m)) } : actor;
      expectErr(await createTeam.execute({ actor: withProduct, productId, name: 'T', level: 2 }), ProductAdministrationNotAllowedError);
      expect(teams.outbox).toEqual([]);
    });
  });

  // The ids of the HTTP routes arrive as the caller typed them: UUID text is case insensitive, so any spelling of an id is that id, and a value that is not an id never reaches
  // a store of BSON UUIDs (it would throw) nor is repeated in the error.
  describe('the ids of the caller are any spelling of an id', () => {
    // The ids a fake generator hands out are counters, which have a letter only sometimes: the ids of these tests are stored under ids WITH letters, whose upper case is another text.
    const LETTERED_PRODUCT = '00000000-0000-7000-8000-00000000ab10';
    const LETTERED_TEAM = '00000000-0000-7000-8000-00000000ab11';
    const LETTERED_AGENT = '00000000-0000-7000-8000-00000000ab12';
    const letteredTeam = async (): Promise<void> => {
      expectOk(await teams.save(Team.fromSnapshot({ id: LETTERED_TEAM, version: 0, productId, name: 'Lettered', level: 2, members: [] })));
    };

    it('CreateTeam finds the product by any spelling of its id, and the team keeps the canonical one', async () => {
      expectOk(await products.save(Product.fromSnapshot({ id: LETTERED_PRODUCT, version: 0, name: 'Lettered', prefix: 'LET', active: true, customerIdentity: null })));
      const team = expectOk(await createTeam.execute({ actor: adminOf(LETTERED_PRODUCT), productId: LETTERED_PRODUCT.toUpperCase(), name: 'Onboarding', level: 2 })).teamId;
      expect((await teams.findById(team)).unwrap().toSnapshot().productId).toBe(LETTERED_PRODUCT);
    });

    it('ChangeTeamLevel, AddTeamMember and RemoveTeamMember find the team by any spelling of its id', async () => {
      await letteredTeam();
      access.give(ADA, productId, 'AGENT');
      expectOk(await addMember.execute({ actor: productAdmin, teamId: LETTERED_TEAM.toUpperCase(), agentId: ADA }));
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: LETTERED_TEAM.toUpperCase(), level: 3 }));
      expectOk(await removeMember.execute({ actor: productAdmin, teamId: LETTERED_TEAM.toUpperCase(), agentId: ADA }));
      expect((await teams.findById(LETTERED_TEAM)).unwrap().toSnapshot()).toMatchObject({ level: 3, members: [] });
    });

    it('AddTeamMember and RemoveTeamMember take the agent by any spelling of its id, and the team keeps the canonical one', async () => {
      const team = await aTeam(2);
      access.give(LETTERED_AGENT, productId, 'AGENT');
      expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId: LETTERED_AGENT.toUpperCase() }));
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([LETTERED_AGENT]);
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: LETTERED_AGENT.toUpperCase() }), TeamMemberAlreadyExistsError);
      expectOk(await removeMember.execute({ actor: productAdmin, teamId: team, agentId: LETTERED_AGENT.toUpperCase() }));
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([]);
    });

    it('a team that is not an id is "not found": the store is not asked and the error does not repeat it', async () => {
      const asked = vi.spyOn(teams, 'findById');
      for (const result of [
        await changeLevel.execute({ actor: productAdmin, teamId: 'ada@example.test', level: 3 }),
        await addMember.execute({ actor: productAdmin, teamId: 'ada@example.test', agentId: ADA }),
        await removeMember.execute({ actor: productAdmin, teamId: 'ada@example.test', agentId: ADA }),
      ]) {
        expect(expectErr(result, TeamNotFoundError).message).not.toContain('ada@example.test');
      }
      expect(asked).not.toHaveBeenCalled();
    });
  });

  describe('ChangeTeamLevel (ADR-0025)', () => {
    it('moves a specialist team to another level, with the old and the new level in the event', async () => {
      const team = await aTeam(2);
      teams.outbox.length = 0;
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 3 }));
      expect((await teams.findById(team)).unwrap().toSnapshot().level).toBe(3);
      expect(teams.outbox.map((e) => [e.type, e.payload])).toEqual([['products.team-level-changed', { teamId: team, productId, from: 2, to: 3 }]]);
    });

    it('does nothing for the level the team already has', async () => {
      const team = await aTeam(2);
      teams.outbox.length = 0;
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 2 }));
      expect(teams.outbox).toEqual([]);
    });

    it('rejects moving a team to level 1 while the product has a help desk', async () => {
      await aTeam(1);
      const team = await aTeam(2);
      teams.outbox.length = 0;
      const save = vi.spyOn(teams, 'save');
      expectErr(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 1 }), HelpDeskAlreadyExistsError);
      expect(save).not.toHaveBeenCalled(); // refused by the rule itself, before any write (the repository's unique index only backs it under a race)
      expect((await teams.findById(team)).unwrap().toSnapshot().level).toBe(2);
      expect(teams.outbox).toEqual([]);
    });

    it('hands back the refusal of the repository when a concurrent writer promoted another team after the check passed', async () => {
      await aTeam(1);
      const team = await aTeam(2);
      teams.outbox.length = 0;
      vi.spyOn(teams, 'findHelpDesk').mockResolvedValue(None);
      expectErr(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 1 }), HelpDeskAlreadyExistsError);
      expect((await teams.findById(team)).unwrap().toSnapshot().level).toBe(2);
      expect(teams.outbox).toEqual([]);
    });

    it('promotes a team to level 1 when the product has no help desk', async () => {
      const team = await aTeam(2);
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 1 }));
      expect((await teams.findHelpDesk(productId)).unwrap().id).toBe(team);
    });

    it('lets a help desk without tickets move to another level, and then another team take its place', async () => {
      const helpDesk = await aTeam(1);
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: helpDesk, level: 2 }));
      expect((await teams.findHelpDesk(productId)).isNone()).toBe(true);
      await aTeam(1, 'New help desk');
    });

    it('rejects moving a help desk that owns tickets (TEAM_OWNS_TICKETS), and still allows level changes of other teams', async () => {
      const helpDesk = await aTeam(1);
      const specialist = await aTeam(2);
      ownership.owners.add(helpDesk);
      teams.outbox.length = 0;
      expectErr(await changeLevel.execute({ actor: productAdmin, teamId: helpDesk, level: 2 }), TeamOwnsTicketsError);
      expect((await teams.findHelpDesk(productId)).unwrap().id).toBe(helpDesk);
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: specialist, level: 3 }));
      expect(teams.outbox.map((e) => e.type)).toEqual(['products.team-level-changed']);
    });

    it('does not ask for the tickets of a team that is not moving away from level 1', async () => {
      const helpDesk = await aTeam(1);
      ownership.owners.add(helpDesk);
      expectOk(await changeLevel.execute({ actor: productAdmin, teamId: helpDesk, level: 1 })); // same level: nothing moves
    });

    it('rejects an invalid level, an unknown team and an actor that does not administer the product', async () => {
      const team = await aTeam(2);
      expectErr(await changeLevel.execute({ actor: productAdmin, teamId: team, level: 0 }), InvalidTeamDataError);
      expectErr(await changeLevel.execute({ actor: productAdmin, teamId: '00000000-0000-7000-8000-0000000000ee', level: 3 }), TeamNotFoundError);
      expectErr(await changeLevel.execute({ actor: adminOf('00000000-0000-7000-8000-0000000000bb'), teamId: team, level: 3 }), ProductAdministrationNotAllowedError);
      expectErr(await changeLevel.execute({ actor: tenantAdmin, teamId: team, level: 3 }), ProductAdministrationNotAllowedError);
      expect((await teams.findById(team)).unwrap().toSnapshot().level).toBe(2);
    });
  });

  describe('AddTeamMember (ADR-0017: a member holds at least AGENT in the product)', () => {
    it('adds an agent that holds a role in the product, with an event of ids only', async () => {
      const team = await aTeam(1);
      access.give(ADA, productId, 'AGENT');
      teams.outbox.length = 0;
      expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([ADA]);
      expect(teams.outbox.map((e) => [e.type, e.payload])).toEqual([['products.team-member-added', { teamId: team, productId, agentId: ADA }]]);
    });

    it.each(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const)('accepts an agent whose role is %s', async (role) => {
      const team = await aTeam(2);
      access.give(ADA, productId, role);
      expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
    });

    it('rejects an agent without a role in the product (or unknown, or inactive), and a role in ANOTHER product does not count', async () => {
      const team = await aTeam(2);
      access.give(GRACE, '00000000-0000-7000-8000-0000000000bb', 'PRODUCT_ADMIN');
      teams.outbox.length = 0;
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }), MemberNotInProductError);
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: GRACE }), MemberNotInProductError);
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([]);
      expect(teams.outbox).toEqual([]);
    });

    // ADR-0121 §4: a member of a team needs at least AGENT, so a VIEWER never belongs to one.
    it('rejects a VIEWER of the product as a member, writing nothing', async () => {
      const team = await aTeam(2);
      access.give(ADA, productId, 'VIEWER');
      teams.outbox.length = 0;
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }), MemberNotInProductError);
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([]);
      expect(teams.outbox).toEqual([]);
    });

    it('rejects a duplicate, an invalid agent id, an unknown team and an actor that does not administer the product', async () => {
      const team = await aTeam(2);
      access.give(ADA, productId, 'AGENT');
      expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }), TeamMemberAlreadyExistsError);
      expectErr(await addMember.execute({ actor: productAdmin, teamId: team, agentId: 'ada' }), InvalidTeamDataError);
      expectErr(await addMember.execute({ actor: productAdmin, teamId: '00000000-0000-7000-8000-0000000000ee', agentId: ADA }), TeamNotFoundError);
      expectErr(await addMember.execute({ actor: adminOf('00000000-0000-7000-8000-0000000000bb'), teamId: team, agentId: ADA }), ProductAdministrationNotAllowedError);
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([ADA]);
    });
  });

  describe('RemoveTeamMember', () => {
    it('removes a member, with an event of ids only', async () => {
      const team = await aTeam(2);
      access.give(ADA, productId, 'AGENT');
      access.give(GRACE, productId, 'AGENT');
      for (const agentId of [ADA, GRACE]) expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId }));
      teams.outbox.length = 0;
      expectOk(await removeMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
      expect((await teams.findById(team)).unwrap().toSnapshot().members).toEqual([GRACE]);
      expect(teams.outbox.map((e) => [e.type, e.payload])).toEqual([['products.team-member-removed', { teamId: team, productId, agentId: ADA }]]);
    });

    it('rejects someone who is not a member, an unknown team and an actor that does not administer the product', async () => {
      const team = await aTeam(2);
      expectErr(await removeMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }), TeamMemberNotFoundError);
      expectErr(await removeMember.execute({ actor: productAdmin, teamId: '00000000-0000-7000-8000-0000000000ee', agentId: ADA }), TeamNotFoundError);
      expectErr(await removeMember.execute({ actor: tenantAdmin, teamId: team, agentId: ADA }), ProductAdministrationNotAllowedError);
    });

    it('still removes an agent whose role was revoked meanwhile: the access check is for adding, never for leaving', async () => {
      const team = await aTeam(2);
      access.give(ADA, productId, 'AGENT');
      expectOk(await addMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
      access.revoke(ADA, productId); // the agent lost its role: nothing grants it any more
      expect((await access.roleIn(ADA, productId)).isNone()).toBe(true);
      expectOk(await removeMember.execute({ actor: productAdmin, teamId: team, agentId: ADA }));
    });
  });
});
