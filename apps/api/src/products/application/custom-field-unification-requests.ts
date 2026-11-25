import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldScope, CustomFieldSource, CustomFieldType, customFieldKeyOf, customFieldUnificationProblem } from '../domain/custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition, CustomFieldDefinitionSnapshot } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldNotFoundError, CustomFieldUnificationIneligibleError, CustomFieldUnificationNotFoundError } from '../domain/custom-field.errors.js';
import type { CustomFieldArchivedError, CustomFieldSharedWithOrganizationError, CustomFieldUnificationProblem, CustomFieldUnifyingError, InvalidCustomFieldDataError } from '../domain/custom-field.errors.js';
import { CustomFieldUnification } from '../domain/custom-field-unification.js';
import type { CustomFieldUnificationSnapshot } from '../domain/custom-field-unification.js';
import type { CustomFieldUnificationRepository } from '../domain/custom-field-unification.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldNotFoundError } from '../domain/organization-custom-field.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { unifyCustomFieldTaskOf } from './custom-field-unification-run.js';
import type { OrganizationCustomFieldPolicy } from './organization-custom-field-administration.js';
import type { CustomFieldUnificationTickets } from './ports/custom-field-unification-stores.js';
import type { ProductReader } from './ports/product.reader.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

/** A unification as the organization admin reads it: ids, status and counts only (ADR-0017: how many tickets, never which). */
export type CustomFieldUnificationView = Omit<CustomFieldUnificationSnapshot, 'version' | 'organizationFieldId' | 'key' | 'step'>;

const viewOf = (u: CustomFieldUnification): CustomFieldUnificationView => {
  const s = u.toSnapshot();
  return {
    id: s.id,
    productId: s.productId,
    localFieldId: s.localFieldId,
    status: s.status,
    ticketsAtStart: s.ticketsAtStart,
    rewritten: { ...s.rewritten },
    startedAt: s.startedAt,
    completedAt: s.completedAt,
    failureReason: s.failureReason,
    failedAt: s.failedAt,
  };
};

/** A product whose own active field has the key of the organization field, and whether it can be unified into it now (else why). */
export interface CustomFieldUnificationCandidate {
  readonly productId: string;
  readonly name: string;
  readonly localFieldId: string;
  readonly tickets: number;
  readonly eligible: boolean;
  readonly reason?: CustomFieldUnificationProblem;
}

export interface CustomFieldUnificationDeps {
  readonly organizations: OrganizationCustomFieldCatalogRepository;
  readonly catalogs: CustomFieldCatalogRepository;
  readonly products: ProductRepository;
  readonly unifications: CustomFieldUnificationRepository;
  readonly tickets: CustomFieldUnificationTickets;
  readonly scheduler: Scheduler;
  readonly policy: OrganizationCustomFieldPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly clock: Clock;
}

/** The organization field of the path, active: `Err(NotFound)` for an id it does not have (or a value that is not an id), `Err(Archived)` for an archived one. */
async function targetOf(organizations: OrganizationCustomFieldCatalogRepository, text: string, active: boolean): Promise<Result<{ target: AdoptableCustomFieldDefinition; definitions: readonly AdoptableCustomFieldDefinition[] }, OrganizationCustomFieldNotFoundError | OrganizationCustomFieldArchivedError>> {
  const id = canonicalUuid(text);
  const definitions = id === undefined ? [] : await organizations.currentDefinitions();
  const target = definitions.find((d) => d.id === id);
  if (target === undefined) return Err(new OrganizationCustomFieldNotFoundError());
  if (active && target.archived) return Err(new OrganizationCustomFieldArchivedError());
  return Ok({ target, definitions });
}

const OPTION_TYPES: readonly string[] = [CustomFieldType.SELECT, CustomFieldType.MULTI_SELECT];

/** `VALUES` when a ticket holds an option value of the static field that the target lacks (checked on the store's side, values never read), else nothing. */
async function valuesProblem(tickets: CustomFieldUnificationTickets, field: CustomFieldDefinitionSnapshot, target: AdoptableCustomFieldDefinition): Promise<CustomFieldUnificationProblem | undefined> {
  if (!OPTION_TYPES.includes(field.type) || field.source !== CustomFieldSource.STATIC) return undefined;
  const outside = await tickets.holdsValueOutside(field.id, field.type as 'SELECT' | 'MULTI_SELECT', target.options.map((o) => o.value));
  return outside ? 'VALUES' : undefined;
}

export interface RequestCustomFieldUnificationCommand {
  readonly actor: ActorRef;
  /** The caller's text, all three: the organization field arrives in a path, the product and its field in the body. */
  readonly fieldId: string;
  readonly productId: string;
  readonly localFieldId: string;
  readonly correlationId?: string;
}

export type RequestCustomFieldUnificationError =
  | ProductAdministrationNotAllowedError
  | OrganizationCustomFieldNotFoundError
  | OrganizationCustomFieldArchivedError
  | ProductNotFoundError
  | InvalidCustomFieldDataError
  | CustomFieldNotFoundError
  | CustomFieldArchivedError
  | CustomFieldSharedWithOrganizationError
  | CustomFieldUnifyingError
  | CustomFieldUnificationIneligibleError
  | ConcurrencyError;

/**
 * ADR-0120 §5 «Unificar», §6: the tenant admin asks to unify a product's own field with the organization field of the same key. In one unit of work: the product's
 * field becomes read only (`unifyingInto`), the unification is recorded with how many tickets hold a value (its start event), and its background task is
 * scheduled. Refused, writing nothing, when the pair does not meet the requirements (another kind, an option the organization lacks, a ticket holding a value it
 * lacks). A repeated request for a field already unifying into it answers that unification and schedules its task again (a task that failed for good resumes).
 */
export class RequestCustomFieldUnification {
  constructor(private readonly deps: CustomFieldUnificationDeps) {}

  async execute(command: RequestCustomFieldUnificationCommand): Promise<Result<CustomFieldUnificationView, RequestCustomFieldUnificationError>> {
    const allowed = this.deps.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const known = await targetOf(this.deps.organizations, command.fieldId, true);
    if (known.isErr()) return known;
    const productId = canonicalUuid(command.productId);
    if (productId === undefined || (await this.deps.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId ?? 'unknown'));
    const localFieldId = canonicalUuid(command.localFieldId);
    if (localFieldId === undefined) return Err(new CustomFieldNotFoundError());
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const started = await retryOnTreeConflict(() =>
      this.deps.unitOfWork.run(async (): Promise<Result<CustomFieldUnification, RequestCustomFieldUnificationError>> => {
        // The organization field as THIS attempt reads it, inside its unit of work: a change the admin made meanwhile is what the pair is checked against.
        const found = await targetOf(this.deps.organizations, command.fieldId, true);
        if (found.isErr()) return found;
        const { target, definitions } = found.unwrap();
        const running = await this.deps.unifications.findRunningOf(localFieldId);
        if (running.isSome() && running.unwrap().organizationFieldId === target.id && running.unwrap().productId === productId) return Ok(running.unwrap());
        const catalog = await this.deps.catalogs.findByProduct(productId);
        const field = catalog.isSome() ? catalog.unwrap().field(localFieldId, definitions) : undefined;
        if (field === undefined || catalog.isNone()) return Err(new CustomFieldNotFoundError());
        const marked = catalog.unwrap().startUnification(localFieldId, target, ctx, definitions);
        if (marked.isErr()) return marked;
        const values = await valuesProblem(this.deps.tickets, field, target);
        if (values !== undefined) return Err(new CustomFieldUnificationIneligibleError(values));
        const unification = CustomFieldUnification.start({ productId, localFieldId, organizationFieldId: target.id, key: target.key, tickets: await this.deps.tickets.countHolding(localFieldId) }, ctx);
        const catalogSaved = await this.deps.catalogs.save(catalog.unwrap());
        if (catalogSaved.isErr()) return catalogSaved;
        const saved = await this.deps.unifications.save(unification);
        return saved.isErr() ? saved : Ok(unification);
      }),
    );
    if (started.isErr()) return started;
    await this.deps.scheduler.schedule(unifyCustomFieldTaskOf(started.unwrap().id, this.deps.clock.now())); // after commit: a repeated request schedules again, deduplicated
    return Ok(viewOf(started.unwrap()));
  }
}

export interface CustomFieldUnificationsView {
  readonly candidates: readonly CustomFieldUnificationCandidate[];
  readonly unifications: readonly CustomFieldUnificationView[];
}

/**
 * ADR-0120 §5, §12: what the organization page shows for one of its fields, the tenant admin only: the products whose own active field has its key (any letter
 * case), each with how many tickets hold a value and whether it can be unified (else the first requirement that fails), and every unification into it, newest
 * first. A field already unifying is not a candidate: its unification is listed. Ticket counts only, never which tickets (ADR-0017).
 */
export class GetCustomFieldUnifications {
  constructor(private readonly deps: Pick<CustomFieldUnificationDeps, 'organizations' | 'catalogs' | 'unifications' | 'tickets' | 'policy'> & { readonly productNames: ProductReader }) {}

  async execute(command: { readonly actor: ActorRef; readonly fieldId: string }): Promise<Result<CustomFieldUnificationsView, ProductAdministrationNotAllowedError | OrganizationCustomFieldNotFoundError | OrganizationCustomFieldArchivedError>> {
    const allowed = this.deps.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const found = await targetOf(this.deps.organizations, command.fieldId, false);
    if (found.isErr()) return found;
    const { target, definitions } = found.unwrap();
    const own = (f: CustomFieldDefinitionSnapshot): boolean =>
      (f.scope ?? CustomFieldScope.PRODUCT) === CustomFieldScope.PRODUCT && !f.archived && f.mergedInto === undefined && f.unifyingInto === undefined && customFieldKeyOf(f.key) === customFieldKeyOf(target.key);
    const fields = (await this.deps.catalogs.findWithOwnFieldKey(target.key)).flatMap((catalog) => catalog.fields(definitions).filter(own).map((field) => ({ productId: catalog.productId, field })));
    const productIds = fields.map((f) => f.productId);
    const names = new Map(productIds.length === 0 ? [] : (await this.deps.productNames.page({ productIds, limit: productIds.length })).map((row) => [row.id, row.name]));
    const candidates: CustomFieldUnificationCandidate[] = [];
    for (const { productId, field } of fields) {
      const reason = customFieldUnificationProblem(field, target) ?? (await valuesProblem(this.deps.tickets, field, target));
      const tickets = await this.deps.tickets.countHolding(field.id);
      candidates.push({ productId, name: names.get(productId) ?? '', localFieldId: field.id, tickets, eligible: reason === undefined, ...(reason === undefined ? {} : { reason }) });
    }
    candidates.sort((a, b) => a.name.localeCompare(b.name));
    return Ok({ candidates, unifications: (await this.deps.unifications.listInto(target.id)).map(viewOf) });
  }
}

/** ADR-0120 §5: one unification into the organization field of the path, for the tenant admin; 404 for one of another field or an unknown one. */
export class GetCustomFieldUnification {
  constructor(private readonly deps: Pick<CustomFieldUnificationDeps, 'unifications' | 'policy'>) {}

  async execute(command: { readonly actor: ActorRef; readonly fieldId: string; readonly unificationId: string }): Promise<Result<CustomFieldUnificationView, ProductAdministrationNotAllowedError | CustomFieldUnificationNotFoundError>> {
    const allowed = this.deps.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    // Both ids are the caller's text, canonicalized like every path id: any letter case finds the row, and a value that is not an id is a 404 that never reaches the store.
    const unificationId = canonicalUuid(command.unificationId);
    if (unificationId === undefined) return Err(new CustomFieldUnificationNotFoundError());
    const found = await this.deps.unifications.findById(unificationId);
    if (found.isNone() || found.unwrap().organizationFieldId !== canonicalUuid(command.fieldId)) return Err(new CustomFieldUnificationNotFoundError());
    return Ok(viewOf(found.unwrap()));
  }
}
