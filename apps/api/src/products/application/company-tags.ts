import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError, SlaCompanyNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { CompanyTagLimitReachedError, CompanyTagNotAvailableError, InvalidTagDataError } from '../domain/tag.errors.js';
import { TagCatalog } from '../domain/tag-catalog.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { CompanyTagAssignments } from './ports/company-tag-assignments.js';
import type { SlaCompanyDirectory } from './ports/sla-company.directory.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

/** The canonical id of a company of the organization, or `Err` for one that does not exist (or a value that is not an id: it never reaches a store). */
async function existingCompany(companies: SlaCompanyDirectory, companyId: string): Promise<Result<string, SlaCompanyNotFoundError>> {
  const id = canonicalUuid(companyId);
  const exists = id !== undefined && (await companies.namesOf([id])).has(id);
  return exists ? Ok(id) : Err(new SlaCompanyNotFoundError());
}

export interface SetCompanyTagsCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The caller's text: it arrives in a path. */
  readonly companyId: string;
  /** The WHOLE set the company is to have in the product, by id; empty clears it. */
  readonly tagIds: readonly string[];
  readonly correlationId?: string;
}

export type SetCompanyTagsError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | SlaCompanyNotFoundError
  | CompanyTagNotAvailableError
  | CompanyTagLimitReachedError
  | InvalidTagDataError // the catalog of a product whose id is not an id: refused before, as ProductNotFoundError
  | ConcurrencyError;

/**
 * `SetCompanyTags` (ADR-0091 §3, docs/04): the PRODUCT_ADMIN of the product sets the whole set of tags a company of the organization has in that product, from the company's
 * page. Policy first; the company must exist and the product too. The product's TAG CATALOG decides (only its active tags enter; a tag the company already has may stay even
 * if archived since) and records `products.company-tags-changed` with the set, ids only; the row is written in the same unit of work, after the catalog is saved, so a set
 * never survives a rollback and never races the archiving of one of its tags (both move the catalog's version; a conflict is retried, deciding again on the newer catalog).
 * The set the company already has, in any order, writes nothing. The ticket does not copy these tags (§3): nothing of a ticket changes here. Answers the resulting set.
 */
export class SetCompanyTags {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: TagCatalogRepository,
    private readonly assignments: CompanyTagAssignments,
    private readonly companies: SlaCompanyDirectory,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SetCompanyTagsCommand): Promise<Result<{ readonly tagIds: readonly string[] }, SetCompanyTagsError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const company = await existingCompany(this.companies, command.companyId);
    if (company.isErr()) return company;
    const companyId = company.unwrap();
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<{ readonly tagIds: readonly string[] }, SetCompanyTagsError>> => {
        if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId));
        const found = await this.catalogs.findByProduct(productId);
        const opened = found.isSome() ? Ok(found.unwrap()) : TagCatalog.open(productId);
        if (opened.isErr()) return opened;
        const catalog = opened.unwrap();
        const current = await this.assignments.tagsOf(productId, companyId);
        const decided = catalog.setCompanyTags(companyId, current, command.tagIds, ctx);
        if (decided.isErr()) return decided;
        const tagIds = decided.unwrap();
        if (catalog.peekEvents().length === 0) return Ok({ tagIds });
        const saved = await this.catalogs.save(catalog);
        if (saved.isErr()) return saved;
        await this.assignments.assign(productId, companyId, tagIds);
        return Ok({ tagIds });
      }),
    );
  }
}

/** One row of the companies with tags in a product: the company, its name (not personal data, ADR-0060 §7) and its tags by id. */
export interface CompanyTagAssignmentRow {
  readonly companyId: string;
  readonly companyName: string;
  readonly tagIds: readonly string[];
}

export interface CompanyTagAssignmentPage {
  readonly items: readonly CompanyTagAssignmentRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

/**
 * ADR-0091 §3, §8: the companies with at least one tag in the product, newest company first, a page at a time (keyset on the company id). Read by every member of the product,
 * as its tag catalog is (ADR-0038): the tags are only meaningful next to the catalog that names them. The policy decides before anything is read.
 */
export class ListCompanyTagAssignments {
  constructor(
    private readonly assignments: CompanyTagAssignments,
    private readonly companies: SlaCompanyDirectory,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly limit?: number; readonly cursor?: string }): Promise<Result<CompanyTagAssignmentPage, ProductAdministrationNotAllowedError | InvalidListQueryError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const rows = await this.assignments.page(productId, { limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    const page = pageOf(rows.map((row) => ({ id: row.companyId, tagIds: row.tagIds })), bounds.limit);
    const names = await this.companies.namesOf(page.items.map((row) => row.id));
    return Ok({ items: page.items.map((row) => ({ companyId: row.id, companyName: names.get(row.id) ?? '', tagIds: [...row.tagIds] })), nextCursor: page.nextCursor });
  }
}

/** The tags a company has in one product (empty where it has none). */
export interface CompanyProductTags {
  readonly productId: string;
  readonly productName: string;
  readonly tagIds: readonly string[];
}

/**
 * ADR-0091 §3, §8: the page of a company shows its tags in each product the viewer holds a role in (ADR-0038; the tenant mark alone reads none), by product name, like its
 * SLA policies (ADR-0060 §6). Any agent; the company must exist in the organization.
 */
export class GetCompanyTags {
  constructor(
    private readonly products: ProductRepository,
    private readonly assignments: CompanyTagAssignments,
    private readonly companies: SlaCompanyDirectory,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly companyId: string }): Promise<Result<{ readonly items: readonly CompanyProductTags[] }, ProductAdministrationNotAllowedError | SlaCompanyNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    const productIds = [...new Set(query.actor.memberships.map((m) => m.productId))];
    const company = await existingCompany(this.companies, query.companyId);
    if (company.isErr()) return company;
    const tagged = await this.assignments.ofCompany(company.unwrap(), productIds);
    const items: CompanyProductTags[] = [];
    for (const productId of productIds) {
      const found = await this.products.findById(productId);
      if (found.isNone()) continue;
      const product = found.unwrap();
      items.push({ productId: product.id, productName: product.name, tagIds: [...(tagged.get(product.id) ?? [])] });
    }
    return Ok({ items: items.sort((a, b) => a.productName.localeCompare(b.productName) || (a.productId < b.productId ? -1 : 1)) });
  }
}
