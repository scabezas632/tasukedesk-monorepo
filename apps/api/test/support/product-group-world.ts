import type { AliasAutomationRuleReferences } from '../../src/products/application/ports/alias-automation-rule-references.js';
import { ProductCreationPolicy } from '../../src/products/application/product-creation.policy.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from '../../src/products/application/product-widget-appearance.js';
import { ProductGroup } from '../../src/products/domain/product-group.js';
import { Product } from '../../src/products/domain/product.js';
import { TopicTree } from '../../src/products/domain/topic-tree.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../src/shared/kernel/widget-appearance.js';
import type { PublicPageOptions } from '../../src/shared/kernel/public-page-options.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import { InMemoryIssuerDirectory } from '../in-memory/in-memory-issuer-directory.js';
import { InMemoryProductGroupRepository } from '../in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../in-memory/in-memory-unit-of-work.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';

export const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
export const GHOST_ID = '00000000-0000-7000-8000-0000000000ee';

/** The organization's administrator (ADR-0116 §1): the only one who manages product groups. */
export const TENANT_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
/** A PRODUCT_ADMIN of `productId`: configures that product, never a group. */
export const productAdminOf = (productId: string): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADMIN_ID,
  tenantAdmin: false,
  memberships: [{ productId, role: 'PRODUCT_ADMIN' }],
  teamIds: [],
});
export const SERVICE: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: GHOST_ID, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] };
export const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' };

export class FakeOrganizationAppearance implements OrganizationWidgetAppearanceReader {
  options: WidgetAppearanceOptions = {};
  brand: BrandOptions = {};
  organizationPublicPages(): Promise<PublicPageOptions> {
    return Promise.resolve({});
  }

  organizationBrand(): Promise<BrandOptions> {
    return Promise.resolve(this.brand);
  }

  organizationOptions(): Promise<WidgetAppearanceOptions> {
    return Promise.resolve(this.options);
  }
}

export class CountingRevision implements WidgetAppearanceRevision {
  bumps = 0;
  bump(): Promise<void> {
    this.bumps += 1;
    return Promise.resolve();
  }
}

/** The automation rules that name aliases (ADR-0116 §14), as automations implements them: records each cleanup; `conflicts` answers that many conflicts first. */
export class RecordingAliasRules implements AliasAutomationRuleReferences {
  readonly forgotten: { productId: string; aliasIds: readonly string[] }[] = [];
  conflicts = 0;

  forgetAliases(productId: string, aliasIds: readonly string[], ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    void ctx;
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      return Promise.resolve(Err(new ConcurrencyError('AutomationRule', productId)));
    }
    this.forgotten.push({ productId, aliasIds: [...aliasIds] });
    return Promise.resolve(Ok(undefined));
  }
}

/**
 * The in-memory world of the product group use cases (ADR-0116): products and groups share one issuer directory, so an issuer is unique among both (§1), plus the
 * topic trees the aliases point into and the organization's widget appearance the groups inherit (§5).
 */
export class ProductGroupWorld {
  readonly issuers = new InMemoryIssuerDirectory();
  readonly products = new InMemoryProductRepository(this.issuers);
  readonly groups = new InMemoryProductGroupRepository(this.issuers);
  readonly trees = new InMemoryTopicTreeRepository();
  readonly organization = new FakeOrganizationAppearance();
  readonly revision = new CountingRevision();
  readonly rules = new RecordingAliasRules();
  readonly unitOfWork = new InMemoryUnitOfWork();
  readonly policy = new ProductCreationPolicy();
  readonly contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  seedContext(): DomainContext {
    return this.contexts.create({ actor: SYSTEM });
  }

  async aProduct(name: string, prefix: string): Promise<Product> {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, this.seedContext()));
    expectOk(await this.products.save(product));
    return product;
  }

  async deactivate(productId: string): Promise<void> {
    const product = (await this.products.findById(productId)).unwrap();
    product.deactivate(this.seedContext());
    expectOk(await this.products.save(product));
  }

  /** A topic tree for `productId` from `[name, parentName | null]` pairs, in order; answers the ids by name. */
  async topicsOf(productId: string, topics: readonly (readonly [string, string | null])[]): Promise<Record<string, string>> {
    const ctx = this.seedContext();
    const found = await this.trees.findByProduct(productId);
    const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(productId));
    const ids: Record<string, string> = Object.fromEntries(tree.topics().map((topic) => [topic.name, topic.id]));
    for (const [name, parent] of topics) ids[name] = expectOk(tree.addTopic({ name, parentTopicId: parent === null ? null : (ids[parent] ?? null) }, ctx));
    expectOk(await this.trees.save(tree));
    return ids;
  }

  async archiveTopic(topicId: string): Promise<void> {
    const tree = (await this.trees.findByTopic(topicId)).unwrap();
    expectOk(tree.archiveTopic(topicId, this.seedContext()));
    expectOk(await this.trees.save(tree));
  }

  /** A stored group with `members`; its seeding events are dropped. */
  async aGroup(name: string, members: readonly string[] = []): Promise<ProductGroup> {
    const ctx = this.seedContext();
    const group = expectOk(ProductGroup.create({ name }, ctx));
    for (const productId of members) expectOk(group.addMember(productId, ctx));
    expectOk(await this.groups.save(group));
    this.groups.outbox.length = 0;
    return (await this.groups.findById(group.id)).unwrap();
  }

  async group(groupId: string): Promise<ProductGroup> {
    return (await this.groups.findById(groupId)).unwrap();
  }

  /** The type of every group event recorded since the last seeding. */
  groupEvents(): string[] {
    return this.groups.outbox.map((event) => event.type);
  }
}
