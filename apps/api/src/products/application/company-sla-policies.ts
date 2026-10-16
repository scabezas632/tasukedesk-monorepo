import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductAdministrationNotAllowedError, SlaCompanyNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, ProductNotFoundError, ProductPrefixTakenError, SlaPolicyNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { CompanySlaAssignments } from './ports/company-sla-assignments.js';
import type { SlaCompanyDirectory } from './ports/sla-company.directory.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface AssignCompanySlaPolicyCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The caller's text: it arrives in a path. */
  readonly companyId: string;
  /** A policy of the product, or `null` to clear the assignment (the default policy applies). */
  readonly policyId: string | null;
  readonly correlationId?: string;
}

export type AssignCompanySlaPolicyError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | SlaCompanyNotFoundError | SlaPolicyNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two cannot happen here

/** The canonical id of a company of the organization, or `Err` for one that does not exist (or a value that is not an id: it never reaches a store). */
async function existingCompany(companies: SlaCompanyDirectory, companyId: string): Promise<Result<{ readonly id: string; readonly name: string }, SlaCompanyNotFoundError>> {
  const id = canonicalUuid(companyId);
  const name = id === undefined ? undefined : (await companies.namesOf([id])).get(id);
  return id === undefined || name === undefined ? Err(new SlaCompanyNotFoundError()) : Ok({ id, name });
}

/**
 * ADR-0060 §3, §6: the PRODUCT_ADMIN of the product assigns a company of the organization one of the product's policies, or clears its assignment (`null`: the default
 * applies). Policy first; the company must exist and the policy be the product's. The product records the fact (ids only) and the assignment row is written in the same unit
 * of work, so an assignment never survives a rollback and never races the deletion of its policy (both move the product's version; a conflict is retried, deciding again).
 * The assignment a company already has, or clearing none, writes nothing. Running clocks are not touched (§4): the clocks that start after take the policy.
 */
export class AssignCompanySlaPolicy {
  constructor(
    private readonly products: ProductRepository,
    private readonly assignments: CompanySlaAssignments,
    private readonly companies: SlaCompanyDirectory,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AssignCompanySlaPolicyCommand): Promise<Result<void, AssignCompanySlaPolicyError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const company = await existingCompany(this.companies, command.companyId);
    if (company.isErr()) return company;
    const companyId = company.unwrap().id;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<void, AssignCompanySlaPolicyError>> => {
        const loaded = await loadProduct(this.products, productId);
        if (loaded.isErr()) return loaded;
        const product = loaded.unwrap();
        const row = await this.assignments.policyOf(productId, companyId);
        const stored = row.isSome() ? row.unwrap() : null;
        // What the company has now: a row of a policy deleted since is no assignment (§8.2).
        const current = stored !== null && product.effectiveSlaPolicy(stored).id === stored ? stored : null;
        const assigned = product.assignCompanySlaPolicy(companyId, command.policyId, ctx);
        if (assigned.isErr()) return assigned;
        const requested = command.policyId === null ? null : product.effectiveSlaPolicy(command.policyId).id;
        if (requested === current) {
          // Nothing changes for the company: nothing is recorded. A row of a deleted policy (cleared here) is dropped quietly.
          if (stored !== current) await this.assignments.assign(productId, companyId, null);
          return Ok(undefined);
        }
        const saved = await this.products.save(product);
        if (saved.isErr()) return saved;
        await this.assignments.assign(productId, companyId, requested);
        return Ok(undefined);
      }),
    );
  }
}

/** One row of the «Empresas» tab: a company and the policy it has in the product, with both names (configuration and a company name, not personal data, §7). */
export interface CompanySlaAssignmentRow {
  readonly companyId: string;
  readonly companyName: string;
  readonly policyId: string;
  readonly policyName: string;
}

export interface CompanySlaAssignmentPage {
  readonly items: readonly CompanySlaAssignmentRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

/**
 * ADR-0060 §6: the companies assigned a policy of the product, newest company first, a page at a time (keyset on the company id), read by the members of the product and the
 * tenant admin as the SLA is. Only assignments to live policies are listed (a deleted policy's companies have the default, §8.2); the companies without one have the default.
 */
export class ListCompanySlaAssignments {
  constructor(
    private readonly products: ProductRepository,
    private readonly assignments: CompanySlaAssignments,
    private readonly companies: SlaCompanyDirectory,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string; readonly limit?: number; readonly cursor?: string }): Promise<Result<CompanySlaAssignmentPage, ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidListQueryError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const { policies } = loaded.unwrap().slaPolicies;
    const rows = await this.assignments.page(productId, { policyIds: policies.map((p) => p.id), limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    const page = pageOf(rows.map((row) => ({ id: row.companyId, policyId: row.policyId })), bounds.limit);
    const names = await this.companies.namesOf(page.items.map((row) => row.id));
    const policyName = (id: string): string => policies.find((p) => p.id === id)?.name ?? '';
    return Ok({
      items: page.items.map((row) => ({ companyId: row.id, companyName: names.get(row.id) ?? '', policyId: row.policyId, policyName: policyName(row.policyId) })),
      nextCursor: page.nextCursor,
    });
  }
}

/** The policy a company has in one product (§6): the assigned one, or the default (`assigned: false`). */
export interface CompanyProductSlaPolicy {
  readonly productId: string;
  readonly productName: string;
  readonly policyId: string;
  readonly policyName: string;
  readonly assigned: boolean;
}

/**
 * ADR-0060 §6: the page of a company shows, read only, which policy it has in each product: only the products the viewer holds a role in (ADR-0038; the tenant mark alone
 * reads none), by product name. Any agent; the company must exist in the organization.
 */
export class GetCompanySlaPolicies {
  constructor(
    private readonly products: ProductRepository,
    private readonly assignments: CompanySlaAssignments,
    private readonly companies: SlaCompanyDirectory,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly companyId: string }): Promise<Result<{ readonly items: readonly CompanyProductSlaPolicy[] }, ProductAdministrationNotAllowedError | SlaCompanyNotFoundError>> {
    if (query.actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    const productIds = [...new Set(query.actor.memberships.map((m) => m.productId))];
    const company = await existingCompany(this.companies, query.companyId);
    if (company.isErr()) return company;
    const assigned = await this.assignments.ofCompany(company.unwrap().id, productIds);
    const items: CompanyProductSlaPolicy[] = [];
    for (const productId of productIds) {
      const found = await this.products.findById(productId);
      if (found.isNone()) continue;
      const product = found.unwrap();
      const policy = product.effectiveSlaPolicy(assigned.get(productId) ?? null);
      items.push({ productId: product.id, productName: product.name, policyId: policy.id, policyName: policy.name, assigned: policy.id === assigned.get(productId) });
    }
    return Ok({ items: items.sort((a, b) => a.productName.localeCompare(b.productName) || (a.productId < b.productId ? -1 : 1)) });
  }
}
