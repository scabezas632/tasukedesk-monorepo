import { Product } from '../../src/products/domain/product.js';
import { StatusCatalog } from '../../src/products/domain/status-catalog.js';
import type { StatusCatalogRepository } from '../../src/products/domain/status-catalog.repository.js';
import { Team } from '../../src/products/domain/team.js';
import { Company } from '../../src/contacts/domain/company.js';
import { Contact } from '../../src/contacts/domain/contact.js';
import type { ContactRepository } from '../../src/contacts/domain/contact.repository.js';
import type { CompanyRepository } from '../../src/contacts/domain/company.repository.js';
import { COMPANY_REPOSITORY, CONTACT_REPOSITORY } from '../../src/contacts/contacts.tokens.js';
import { TopicTree } from '../../src/products/domain/topic-tree.js';
import type { TopicTreeRepository } from '../../src/products/domain/topic-tree.repository.js';
import { Workflow } from '../../src/products/domain/workflow.js';
import type { WorkflowRepository } from '../../src/products/domain/workflow.repository.js';
import type { TeamRepository } from '../../src/products/domain/team.repository.js';
import type { ProductRepository } from '../../src/products/domain/product.repository.js';
import { PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, TEAM_REPOSITORY, TOPIC_TREE_REPOSITORY, WORKFLOW_REPOSITORY } from '../../src/products/products.tokens.js';
import { Agent } from '../../src/identity/domain/agent.js';
import type { AgentRepository } from '../../src/identity/domain/agent.repository.js';
import { ApiKey } from '../../src/identity/domain/api-key.js';
import type { ApiKeyRepository } from '../../src/identity/domain/api-key.repository.js';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { AGENT_REPOSITORY, AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import { API_KEY_REPOSITORY } from '../../src/identity/api-key.tokens.js';
import type { TestApp } from './app.js';
import type { StatusCategory } from '../../src/shared/kernel/status-category.js';
import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import { FakeClock } from '../fakes/fake-clock.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';
import { ID_GENERATOR } from '../../src/shared/shared.tokens.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';

/**
 * Ids with letters in them, so that their upper case spelling is ANOTHER text for the same id (UUID text is case insensitive, and an id arrives in a path as the caller
 * wrote it). The ids a fake generator hands out are counters, which have a letter only sometimes: a test of "any spelling of the id" that used one would pass without
 * proving anything, and fail at random if it asserted that it had a letter. So the tests store what they need under these fixed ids.
 */
export const LETTERED_AGENT = '00000000-0000-7000-8000-00000000ab01';
export const LETTERED_ADMIN = '00000000-0000-7000-8000-00000000ab02';
export const LETTERED_KEY = '00000000-0000-7000-8000-00000000ab03';
export const LETTERED_PRODUCT = '00000000-0000-7000-8000-00000000ab04';
export const LETTERED_TEAM = '00000000-0000-7000-8000-00000000ab05';
export const LETTERED_CONTACT = '00000000-0000-7000-8000-00000000ab09';
export const LETTERED_COMPANY = '00000000-0000-7000-8000-00000000ab08';
export const LETTERED_TOPIC = '00000000-0000-7000-8000-00000000ab07';
export const LETTERED_STATUS = '00000000-0000-7000-8000-00000000ab06';

/** Stores an active agent under that id (through the real repository) and answers the headers of its access token. */
export async function storeAgent(app: TestApp, id: string, options: { readonly tenantAdmin?: boolean } = {}): Promise<Record<string, string>> {
  const agent = Agent.fromSnapshot({ id, version: 0, displayName: 'Lettered Agent', email: null, active: true, tenantAdmin: options.tenantAdmin ?? false, identities: [], memberships: [] });
  expectOk(await app.get<AgentRepository>(AGENT_REPOSITORY).save(agent));
  return { Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(id, TEST_TENANT_ID)).accessToken}` };
}

/** Stores a key of a product under that id (through the real repository). Its secret is nobody's: it only has to exist, to be listed and revoked. */
export async function storeApiKey(app: TestApp, id: string, productId: string, createdBy: string): Promise<void> {
  const key = ApiKey.fromSnapshot({
    id,
    version: 0,
    productId,
    label: 'Lettered key',
    scopes: ['tickets:read'],
    prefix: 'ab'.repeat(8),
    secretHash: 'cd'.repeat(32),
    createdBy,
    createdAt: new Date('2026-06-01T12:00:00.000Z'),
    lastUsedAt: null,
    revokedAt: null,
  });
  expectOk(await app.get<ApiKeyRepository>(API_KEY_REPOSITORY).save(key));
}

/** Stores an active product under that id (through the real repository), with no customer identity and no teams: it only has to exist. */
export async function storeProduct(app: TestApp, id: string, prefix: string): Promise<void> {
  const product = Product.fromSnapshot({ id, version: 0, name: 'Lettered Product', prefix, active: true, customerIdentity: null });
  expectOk(await app.get<ProductRepository>(PRODUCT_REPOSITORY).save(product));
}

/** Stores a team of a product under that id (through the real repository), with the members it is given. */
export async function storeTeam(app: TestApp, id: string, productId: string, level: number, members: string[] = []): Promise<void> {
  expectOk(await app.get<TeamRepository>(TEAM_REPOSITORY).save(Team.fromSnapshot({ id, version: 0, productId, name: 'Lettered Team', level, members })));
}

/** Stores the eight default statuses of a product under that id (through the real repository), plus the statuses it is given (ids with letters: the world's counter has none). */
export async function storeCatalog(app: TestApp, productId: string, extra: ReadonlyArray<{ readonly id: string; readonly name: string; readonly category: StatusCategory }> = []): Promise<void> {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), app.get<IdGenerator>(ID_GENERATOR)).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const seeded = StatusCatalog.seed(productId, ctx).catalog.toSnapshot();
  const statuses = [...seeded.statuses, ...extra.map((status) => ({ ...status, archived: false, syncRole: null }))];
  expectOk(await app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).save(StatusCatalog.fromSnapshot({ ...seeded, statuses })));
}

/** Stores the eight default statuses and the first version of the default flow of a product under that id (through the real repositories); answers the ids of the eight statuses. */
export async function storeWorkflow(app: TestApp, productId: string): Promise<Record<string, string>> {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), app.get<IdGenerator>(ID_GENERATOR)).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const seeded = StatusCatalog.seed(productId, ctx);
  expectOk(await app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).save(seeded.catalog));
  expectOk(await app.get<WorkflowRepository>(WORKFLOW_REPOSITORY).save(Workflow.seedDefault(productId, seeded.ids, seeded.catalog, ctx)));
  return { ...seeded.ids };
}

/** Stores an active root topic of a product under that id, in the product's tree (through the real repository). */
export async function storeTopic(app: TestApp, id: string, productId: string, name: string): Promise<void> {
  const trees = app.get<TopicTreeRepository>(TOPIC_TREE_REPOSITORY);
  const found = await trees.findByProduct(productId);
  const { version, topics } = found.isSome() ? found.unwrap().toSnapshot() : { version: 0, topics: [] };
  expectOk(await trees.save(TopicTree.fromSnapshot({ id: productId, version, topics: [...topics, { id, parentTopicId: null, name, archived: false }] })));
}

/** Stores a company under that id (through the real repository). */
export async function storeCompany(app: TestApp, id: string, name: string, domains: string[] = []): Promise<void> {
  expectOk(await app.get<CompanyRepository>(COMPANY_REPOSITORY).save(Company.fromSnapshot({ id, version: 0, name, domains })));
}

/** Stores a contact under that id (through the real repository), known in the product it names (an identity of that product), or in none when the product is `null`. */
export async function storeContact(app: TestApp, id: string, productId: string | null, email: string, companyId: string | null = null): Promise<void> {
  const identities = productId === null ? [] : [{ productId, externalUserId: `user-of-${id}` }];
  expectOk(await app.get<ContactRepository>(CONTACT_REPOSITORY).save(Contact.fromSnapshot({ id, version: 0, email, displayName: 'Jane Doe', companyId, identities, bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null })));
}
