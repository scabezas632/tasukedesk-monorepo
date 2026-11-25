import type { AppLogger } from '../../shared/application/app-logger.js';
import { PermanentHandlerError } from '../../shared/application/permanent-handler-error.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldUnificationIneligibleError, CustomFieldUnificationNotFoundError } from '../domain/custom-field.errors.js';
import { CustomFieldUnificationStep } from '../domain/custom-field-unification.js';
import type { CustomFieldUnification } from '../domain/custom-field-unification.js';
import type { CustomFieldUnificationRepository } from '../domain/custom-field-unification.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldNotFoundError } from '../domain/organization-custom-field.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { saveCustomFieldCatalog } from './organization-custom-field-administration.js';
import type { CustomFieldIdRewrite, CustomFieldUnificationAutomations, CustomFieldUnificationTickets } from './ports/custom-field-unification-stores.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

/** ADR-0120 §5 «Unificar»: the scheduler task that runs one unification, `{ unificationId }`, one per unification at a time (its dedupe key). */
export const UNIFY_CUSTOM_FIELD_TASK = 'products.unify-custom-field';
export const unifyCustomFieldTaskOf = (unificationId: string, runAt: Date): ScheduleTask => ({ type: UNIFY_CUSTOM_FIELD_TASK, payload: { unificationId }, runAt, dedupeKey: `unify-custom-field:${unificationId}` });

/** How many tickets one batch rewrites (one transaction), and how many batches one run of the task makes before it gives its lane back and runs again. */
export const UNIFICATION_BATCH_SIZE = 200;
export const UNIFICATION_BATCHES_PER_RUN = 25;

/** `DONE`: nothing left (completed now or before); `MORE`: this run used its share, run again; `GONE`: no such unification in the tenant. */
export type UnificationRunOutcome = 'DONE' | 'MORE' | 'GONE';

export interface RunCustomFieldUnificationDeps {
  readonly unifications: CustomFieldUnificationRepository;
  readonly catalogs: CustomFieldCatalogRepository;
  readonly organizations: OrganizationCustomFieldCatalogRepository;
  readonly trees: TopicTreeRepository;
  readonly tickets: CustomFieldUnificationTickets;
  readonly automations: CustomFieldUnificationAutomations;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  readonly batchSize?: number;
  readonly batchesPerRun?: number;
}

const rewriteOf = (u: CustomFieldUnification): CustomFieldIdRewrite => ({ from: u.localFieldId, to: u.organizationFieldId, key: u.key });

/**
 * ADR-0120 §5 «Unificar», §9: the background work of one unification. In batches, each its own unit of work that rewrites the tickets holding the product's field
 * and adds their count to the unification (so the count is exact however often the task stops and resumes); once none holds it, ONE unit of work switches the
 * product to the organization field (its catalog, its topic rules and its automation rules); then a last pass, batch by batch, takes the tickets an agent wrote
 * with the old id meanwhile, until none holds it, and the unification completes. Every step reloads what it changes and is idempotent, so a run that dies
 * anywhere runs again from where the stored state says. No value of a ticket is read or logged: lines carry ids, the key, counts and the tenant only.
 */
export class RunCustomFieldUnification {
  constructor(private readonly deps: RunCustomFieldUnificationDeps) {}

  async execute(command: { readonly tenantId: TenantId; readonly unificationId: string }): Promise<UnificationRunOutcome> {
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'custom-field-unification' } });
    for (let batch = 0; batch < (this.deps.batchesPerRun ?? UNIFICATION_BATCHES_PER_RUN); batch += 1) {
      const found = await this.deps.unifications.findById(command.unificationId);
      if (found.isNone()) return 'GONE';
      const unification = found.unwrap();
      if (!unification.running) return 'DONE';
      if ((await this.rewriteBatch(unification.id)) > 0) continue;
      if (unification.step === CustomFieldUnificationStep.TICKETS) await this.switchToOrganizationField(command.tenantId, unification.id, ctx);
      else if (await this.complete(command.tenantId, unification.id, ctx)) return 'DONE';
    }
    return 'MORE';
  }

  private async rewriteBatch(unificationId: string): Promise<number> {
    const rewritten = await this.deps.unitOfWork.run(async (): Promise<Result<number, ConcurrencyError>> => {
      const unification = (await this.deps.unifications.findById(unificationId)).unwrap();
      const count = await this.deps.tickets.rewriteBatch(rewriteOf(unification), this.deps.batchSize ?? UNIFICATION_BATCH_SIZE);
      if (count === 0) return Ok(0);
      unification.recordTickets(count);
      const saved = await this.deps.unifications.save(unification);
      return saved.isErr() ? saved : Ok(count);
    });
    if (rewritten.isErr()) throw rewritten.unwrapErr(); // another runner holds it (a lost lease): the scheduler retries
    return rewritten.unwrap();
  }

  /** The catalog, the topic rules and the automation rules name the organization field, in one unit of work; a conflict with an admin's write is retried. */
  private async switchToOrganizationField(tenantId: TenantId, unificationId: string, ctx: DomainContext): Promise<void> {
    const switched = await retryOnTreeConflict(() =>
      this.deps.unitOfWork.run(async (): Promise<Result<CustomFieldUnification, DomainError>> => {
        const unification = (await this.deps.unifications.findById(unificationId)).unwrap();
        if (unification.step !== CustomFieldUnificationStep.TICKETS) return Ok(unification);
        const definitions = await this.deps.organizations.currentDefinitions();
        const target = definitions.find((d) => d.id === unification.organizationFieldId);
        if (target === undefined) return Err(new OrganizationCustomFieldNotFoundError());
        const found = await this.deps.catalogs.findByProduct(unification.productId);
        if (found.isNone()) return Err(new CustomFieldUnificationNotFoundError());
        const catalog = found.unwrap();
        const done = catalog.completeUnification(unification.localFieldId, target, ctx, definitions);
        if (done.isErr()) return done;
        const tree = await this.deps.trees.findByProduct(unification.productId);
        const topicRules = tree.isSome() ? tree.unwrap().moveFieldRules(unification.localFieldId, unification.organizationFieldId) : 0;
        if (topicRules > 0) {
          const saved = await this.deps.trees.save(tree.unwrap());
          if (saved.isErr()) return saved;
        }
        const automationRules = await this.deps.automations.rewriteConditions(unification.productId, rewriteOf(unification), ctx);
        if (automationRules.isErr()) return automationRules;
        await this.deps.tickets.recordMerge(rewriteOf(unification)); // from now on a stale save of a ticket stores the organization field's id
        const catalogSaved = await saveCustomFieldCatalog(this.deps.catalogs, this.deps.trees, catalog, ctx); // the merged field had its topic rules moved: none to drop
        if (catalogSaved.isErr()) return catalogSaved;
        unification.recordSwitch({ topicRules, conditions: done.unwrap().conditions, automationRules: automationRules.unwrap() });
        const saved = await this.deps.unifications.save(unification);
        return saved.isErr() ? saved : Ok(unification);
      }),
    );
    if (switched.isErr()) {
      const error = switched.unwrapErr();
      if (error instanceof ConcurrencyError) throw error; // still conflicting after the retries: the scheduler retries later
      // A refusal no retry can change (the organization field is gone, or the pair no longer meets the requirements because a change raced the request): nothing
      // is merged, the task fails for good and the field stays read only until someone decides. The reason is one of the fixed problems, never a value.
      if (error instanceof CustomFieldUnificationIneligibleError) {
        const u = (await this.deps.unifications.findById(unificationId)).unwrap().toSnapshot();
        this.deps.logger.error('custom_field_unification_ineligible', { tenantId, unificationId, productId: u.productId, fieldId: u.organizationFieldId, localFieldId: u.localFieldId, key: u.key, reason: error.reason });
      }
      throw new PermanentHandlerError('A custom field unification cannot switch to the organization field', error.code);
    }
    const u = switched.unwrap().toSnapshot();
    this.deps.logger.info('custom_field_unification_switched', { tenantId, unificationId, productId: u.productId, fieldId: u.organizationFieldId, localFieldId: u.localFieldId, key: u.key, topicRules: u.rewritten.topicRules, conditions: u.rewritten.conditions, automationRules: u.rewritten.automationRules });
  }

  /**
   * Completes the unification, unless a ticket holds the old id again: checked inside the unit of work that completes, after the empty batch, so a ticket written
   * with it in between is taken by another pass instead of being left behind (`false`: pass again). A save that reaches the store after this commit is not left
   * behind either: from the switch on, the ticket store writes the old id as the organization field's (`recordMerge`).
   */
  private async complete(tenantId: TenantId, unificationId: string, ctx: DomainContext): Promise<boolean> {
    const completed = await this.deps.unitOfWork.run(async (): Promise<Result<CustomFieldUnification | null, ConcurrencyError>> => {
      const unification = (await this.deps.unifications.findById(unificationId)).unwrap();
      if ((await this.deps.tickets.countHolding(unification.localFieldId)) > 0) return Ok(null);
      unification.complete(ctx);
      const saved = await this.deps.unifications.save(unification);
      return saved.isErr() ? saved : Ok(unification);
    });
    if (completed.isErr()) throw completed.unwrapErr();
    const done = completed.unwrap();
    if (done === null) return false;
    const u = done.toSnapshot();
    this.deps.logger.info('custom_field_unification_completed', { tenantId, unificationId, productId: u.productId, fieldId: u.organizationFieldId, localFieldId: u.localFieldId, key: u.key, tickets: u.rewritten.tickets });
    return true;
  }
}
