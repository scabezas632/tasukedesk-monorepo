import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../../shared/kernel/product-member-read.policy.js';
import type { AutomationRuleLabelList } from '@tasuke/contracts';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AutomationRuleOrder } from '../domain/automation-rule-order.js';
import type { AutomationRuleRun, AutomationRuleRunLog } from '../domain/automation-rule-run.js';
import { AutomationRuleNotFoundError } from '../domain/automation-rule.errors.js';
import type { AutomationRuleOrderMismatchError, InvalidAutomationRuleError } from '../domain/automation-rule.errors.js';
import { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationAction, AutomationConditions, AutomationRuleDefinition, AutomationTrigger } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationTimeRuleApplications } from '../domain/automation-time-rule-application.js';
import { checkReferences, holdAliases } from './automation-rule-references.js';
import type { AutomationReferenceError } from './automation-rule-references.js';
import type { AutomationAgentDirectory } from './ports/automation-agent.directory.js';
import type { AutomationProductDirectory } from './ports/automation-product.directory.js';
import type { AutomationQuickReplyDirectory } from './ports/automation-quick-reply.directory.js';
import type { AutomationTicketDirectory, AutomationTicketSummary } from './ports/automation-ticket.directory.js';

/** What every administration use case of an automation rule shares (ADR-0085 §7). */
export interface AutomationRuleAdministrationDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  readonly products: AutomationProductDirectory;
  readonly agents: AutomationAgentDirectory;
  readonly quickReplies: AutomationQuickReplyDirectory;
  /** The tickets each rule by time applied to (ADR-0085 §4), forgotten when what decides them changes. */
  readonly applications: AutomationTimeRuleApplications;
  readonly policy: ProductConfigurationPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** How many times creating or deleting a rule loads, changes and saves the product's order before it answers the conflict (409). */
export const RULE_ORDER_ATTEMPTS = 3;

/**
 * The order of a product's rules is one aggregate, so two admins creating rules at once meet on its version. Every attempt is a unit of work of its own that
 * reads again and decides again; only a `ConcurrencyError` is retried, and at most `RULE_ORDER_ATTEMPTS` times.
 */
async function retryOnOrderConflict<T, E>(attempt: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
  for (let attempts = 1; ; attempts += 1) {
    const result = await attempt();
    if (result.isOk() || attempts >= RULE_ORDER_ATTEMPTS || !(result.unwrapErr() instanceof ConcurrencyError)) return result;
  }
}

/** A rule as the administration reads it: its definition, whether it runs, where it is in the product's list (from 0) and the version to edit it at. */
export interface AutomationRuleView {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly position: number;
  readonly trigger: AutomationTrigger;
  readonly conditions: AutomationConditions;
  readonly actions: readonly AutomationAction[];
  readonly stopProcessing: boolean;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A rule in the list, with when it last applied to a ticket (ADR-0148 §3): `null` when the history, which keeps 90 days, has no run of it. */
export interface AutomationRuleListItem extends AutomationRuleView {
  readonly lastRanAt: Date | null;
}

/** The rules of a product in the order they apply, and the version of that order (what a reorder must name). */
export interface AutomationRuleList {
  readonly items: readonly AutomationRuleListItem[];
  readonly version: number;
}

const viewOf = (rule: AutomationRule, position: number): AutomationRuleView => {
  const s = rule.toSnapshot();
  return { ...s, position, version: rule.version };
};

/** Ids are canonical inside: another spelling of the same id is the same id, and a value that is not an id never reaches the policy's comparison or a store. */
const canonical = (id: string): string => canonicalUuid(id) ?? id;

const orderOf = async (orders: AutomationRuleOrderRepository, productId: string): Promise<AutomationRuleOrder> =>
  (await orders.findByProduct(productId)).unwrapOr(AutomationRuleOrder.empty(productId));

/**
 * The rules in the order's sequence. A rule the order does not hold (it cannot happen through these use cases: creating and deleting write both in one unit of
 * work) goes last, oldest first, so the list never hides a rule.
 */
function ordered(rules: readonly AutomationRule[], order: AutomationRuleOrder): AutomationRuleView[] {
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const listed = order.ruleIds.flatMap((id) => {
    const rule = byId.get(id);
    return rule === undefined ? [] : [rule];
  });
  const rest = rules.filter((rule) => order.positionOf(rule.id) === undefined).sort((a, b) => a.toSnapshot().createdAt.getTime() - b.toSnapshot().createdAt.getTime() || a.id.localeCompare(b.id));
  return [...listed, ...rest].map((rule, position) => viewOf(rule, position));
}

/**
 * The PRODUCT_ADMIN of the product (ADR-0017, §7), policy first; then the product must exist in the organization of the context, so a role naming a product
 * it does not have (of another organization) finds nothing (ADR-0030) and no rule is ever stored for it.
 */
export async function authorize(deps: { readonly policy: ProductConfigurationPolicy; readonly products: Pick<AutomationProductDirectory, 'productExists'> }, actor: ActorRef, productId: string): Promise<Result<void, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
  const allowed = deps.policy.check(actor, productId);
  if (allowed.isErr()) return allowed;
  return (await deps.products.productExists(productId)) ? Ok(undefined) : Err(new ProductNotFoundError(productId));
}

/** The rule of THAT product: one of another product is not found, so a role in one product reveals nothing of another (golden rule 9). */
async function loadRule(rules: AutomationRuleRepository, productId: string, ruleId: string): Promise<Result<AutomationRule, AutomationRuleNotFoundError>> {
  const found = await rules.findById(ruleId);
  if (found.isNone() || found.unwrap().productId !== productId) return Err(new AutomationRuleNotFoundError());
  return Ok(found.unwrap());
}

interface ProductCommand {
  /** An agent, authenticated with a Tasuke access token: the PRODUCT_ADMIN of the product. */
  readonly actor: ActorRef;
  readonly productId: string;
  readonly correlationId?: string;
}

interface RuleCommand extends ProductCommand {
  readonly ruleId: string;
}

export interface CreateAutomationRuleCommand extends ProductCommand {
  readonly enabled: boolean;
  readonly rule: AutomationRuleDefinition;
}

export type CreateAutomationRuleError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidAutomationRuleError | AutomationReferenceError | ConcurrencyError;

/** ADR-0085 §7: a new rule of the product, last in its list. Its shape is the domain's; every id it names is checked against THE product (422). */
export class CreateAutomationRule {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  async execute(command: CreateAutomationRuleCommand): Promise<Result<{ readonly ruleId: string; readonly version: number }, CreateAutomationRuleError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const created = AutomationRule.create({ productId, enabled: command.enabled, ...command.rule }, ctx);
    if (created.isErr()) return created;
    const rule = created.unwrap();
    const references = await checkReferences(this.deps, rule);
    if (references.isErr()) return references;
    // A retry writes the same new rule: nothing of it was written by the attempt that met the conflict.
    return retryOnOrderConflict(() =>
      this.deps.unitOfWork.run(async (): Promise<Result<{ readonly ruleId: string; readonly version: number }, CreateAutomationRuleError>> => {
        const held = await holdAliases(this.deps.products, rule); // a conflict on a group is retried as one on the order
        if (held.isErr()) return held;
        const order = await orderOf(this.deps.orders, productId);
        order.append(rule.id);
        const savedOrder = await this.deps.orders.save(order); // the order first: a conflict there is retried before the rule is written
        if (savedOrder.isErr()) return savedOrder;
        const savedRule = await this.deps.rules.save(rule);
        if (savedRule.isErr()) return savedRule;
        return Ok({ ruleId: rule.id, version: rule.version + 1 });
      }),
    );
  }
}

export interface UpdateAutomationRuleCommand extends RuleCommand {
  /** The version of the rule the admin edited: another one is a 409, so an edit never silently overwrites another (ADR-0085 §7). */
  readonly expectedVersion: number;
  readonly rule: AutomationRuleDefinition;
}

export type UpdateAutomationRuleError = ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleNotFoundError | InvalidAutomationRuleError | AutomationReferenceError | ConcurrencyError;

/** What decides which tickets a rule by time applies to: its trigger and its conditions (its name, actions and «no seguir» do not). */
const timeScopeOf = (rule: AutomationRule): string => JSON.stringify([rule.trigger, rule.conditions]);

/**
 * ADR-0085 §7: replaces the whole definition of a rule at the version the admin saw. Whether it runs and its place in the list do not change. When the admin
 * edited the trigger or the conditions of a rule by time, its remembered applications are forgotten in the same unit of work (decision of 2026-10-25), so
 * it applies again to the tickets that meet it now.
 */
export class UpdateAutomationRule {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  async execute(command: UpdateAutomationRuleCommand): Promise<Result<{ readonly version: number }, UpdateAutomationRuleError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<{ readonly version: number }, UpdateAutomationRuleError>> => {
      const loaded = await loadRule(this.deps.rules, productId, command.ruleId);
      if (loaded.isErr()) return loaded;
      const rule = loaded.unwrap();
      if (rule.version !== command.expectedVersion) return Err(new ConcurrencyError('AutomationRule', rule.id));
      const wasByTime = rule.trigger.type === 'TIME';
      const scopeBefore = timeScopeOf(rule);
      const updated = rule.update(command.rule, ctx);
      if (updated.isErr()) return updated;
      const references = await checkReferences(this.deps, rule);
      if (references.isErr()) return references;
      const held = await holdAliases(this.deps.products, rule);
      if (held.isErr()) return held;
      const saved = await this.deps.rules.save(rule);
      if (saved.isErr()) return saved;
      if (wasByTime && timeScopeOf(rule) !== scopeBefore) await this.deps.applications.forgetRule(rule.id);
      return Ok({ version: rule.version + 1 });
    });
  }
}

export type SwitchAutomationRuleError = ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleNotFoundError | ConcurrencyError;

/** Turns a rule on or off (ADR-0085 §7). Idempotent; it keeps its definition and its place. */
abstract class SwitchAutomationRule {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  protected abstract apply(rule: AutomationRule, ctx: DomainContext): void;

  async execute(command: RuleCommand): Promise<Result<void, SwitchAutomationRuleError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, SwitchAutomationRuleError>> => {
      const loaded = await loadRule(this.deps.rules, productId, command.ruleId);
      if (loaded.isErr()) return loaded;
      const rule = loaded.unwrap();
      this.apply(rule, ctx);
      if (rule.peekEvents().length === 0) return Ok(undefined); // already so: nothing to write
      return this.deps.rules.save(rule);
    });
  }
}

export class EnableAutomationRule extends SwitchAutomationRule {
  protected apply(rule: AutomationRule, ctx: DomainContext): void {
    rule.enable(ctx);
  }
}

export class DisableAutomationRule extends SwitchAutomationRule {
  protected apply(rule: AutomationRule, ctx: DomainContext): void {
    rule.disable(ctx);
  }
}

export type DeleteAutomationRuleError = ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleNotFoundError | ConcurrencyError;

/**
 * ADR-0085 §7: the definitive delete of a rule, on or off; it leaves the product's list and the others keep their order. The tickets it remembered as a
 * rule by time (§4) are forgotten in the same unit of work, so nothing of it waits for the next change of a ticket.
 */
export class DeleteAutomationRule {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  async execute(command: RuleCommand): Promise<Result<void, DeleteAutomationRuleError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    return retryOnOrderConflict(() =>
      this.deps.unitOfWork.run(async (): Promise<Result<void, DeleteAutomationRuleError>> => {
        const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
        const loaded = await loadRule(this.deps.rules, productId, command.ruleId);
        if (loaded.isErr()) return loaded;
        const rule = loaded.unwrap();
        const order = await orderOf(this.deps.orders, productId);
        if (order.positionOf(rule.id) !== undefined) {
          order.remove(rule.id);
          const savedOrder = await this.deps.orders.save(order);
          if (savedOrder.isErr()) return savedOrder;
        }
        rule.delete(ctx);
        const saved = await this.deps.rules.save(rule);
        if (saved.isErr()) return saved;
        await this.deps.applications.forgetRule(rule.id);
        return Ok(undefined);
      }),
    );
  }
}

export interface ReorderAutomationRulesCommand extends ProductCommand {
  /** Every rule of the product, first to last. */
  readonly ruleIds: readonly string[];
  /** The version of the order the admin saw (0 for a product without rules): another one is a 409. */
  readonly expectedVersion: number;
}

export type ReorderAutomationRulesError = ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleOrderMismatchError | ConcurrencyError;

/**
 * ADR-0085 §4, §7: the new order of the product's rules, whole, at the version the admin saw. A rule created, deleted or a reorder made since is a 409 (the
 * list they saw is not the list there is); a list that is not every rule once is a 422. The same order changes nothing and keeps the version.
 */
export class ReorderAutomationRules {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  async execute(command: ReorderAutomationRulesCommand): Promise<Result<{ readonly version: number }, ReorderAutomationRulesError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<{ readonly version: number }, ReorderAutomationRulesError>> => {
      const order = await orderOf(this.deps.orders, productId);
      if (order.version !== command.expectedVersion) return Err(new ConcurrencyError('AutomationRuleOrder', productId));
      const reordered = order.reorder(command.ruleIds, ctx);
      if (reordered.isErr()) return reordered;
      if (order.peekEvents().length === 0) return Ok({ version: order.version }); // the same order: nothing to write
      const saved = await this.deps.orders.save(order);
      if (saved.isErr()) return saved;
      return Ok({ version: order.version + 1 });
    });
  }
}

/** ADR-0085 §7, §10: the rules of the product for its automations screen, in the order they apply, each with when it last did (ADR-0148 §3). Its PRODUCT_ADMIN only: rules are configuration. */
export class ListAutomationRules {
  constructor(private readonly deps: AutomationRuleAdministrationDeps & { readonly runs: Pick<AutomationRuleRunLog, 'lastRanAtOf'> }) {}

  async execute(query: ProductCommand): Promise<Result<AutomationRuleList, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonical(query.productId);
    const allowed = await authorize(this.deps, query.actor, productId);
    if (allowed.isErr()) return allowed;
    const [order, rules] = [await orderOf(this.deps.orders, productId), await this.deps.rules.listByProduct(productId)];
    const lastRanAt = await this.deps.runs.lastRanAtOf(rules.map((rule) => rule.id));
    return Ok({ items: ordered(rules, order).map((rule) => ({ ...rule, lastRanAt: lastRanAt.get(rule.id) ?? null })), version: order.version });
  }
}

/** One rule of the product, with its place in the list. */
export class GetAutomationRule {
  constructor(private readonly deps: AutomationRuleAdministrationDeps) {}

  async execute(query: RuleCommand): Promise<Result<AutomationRuleView, ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleNotFoundError>> {
    const productId = canonical(query.productId);
    const allowed = await authorize(this.deps, query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadRule(this.deps.rules, productId, query.ruleId);
    if (loaded.isErr()) return loaded;
    const [order, rules] = [await orderOf(this.deps.orders, productId), await this.deps.rules.listByProduct(productId)];
    const view = ordered(rules, order).find((rule) => rule.id === loaded.unwrap().id);
    return view === undefined ? Err(new AutomationRuleNotFoundError()) : Ok(view);
  }
}

export interface ListAutomationRuleRunsCommand extends RuleCommand {
  readonly limit?: number;
  readonly cursor?: string;
}

export type ListAutomationRuleRunsError = ProductAdministrationNotAllowedError | ProductNotFoundError | AutomationRuleNotFoundError | InvalidListQueryError;

/** A run of the history with the ticket it ran on, as the reader sees it now (ADR-0148 §2); `null` for one they do not read, or that is gone. */
export interface AutomationRuleRunView extends AutomationRuleRun {
  readonly ticket: Pick<AutomationTicketSummary, 'number' | 'subject' | 'contentWithheld'> | null;
}

/**
 * ADR-0085 §7, «historial de ejecuciones»: a page of the rule's runs, newest first (25 by default, 1 to 100): when it ran, on which ticket and what each
 * action did or why it could not. The PRODUCT_ADMIN of the product, as for the rule itself; a rule of another product is not found.
 */
export class ListAutomationRuleRuns {
  constructor(private readonly deps: AutomationRuleAdministrationDeps & { readonly runs: AutomationRuleRunLog; readonly tickets: AutomationTicketDirectory }) {}

  async execute(command: ListAutomationRuleRunsCommand): Promise<Result<{ readonly items: readonly AutomationRuleRunView[]; readonly nextCursor: string | null }, ListAutomationRuleRunsError>> {
    const productId = canonical(command.productId);
    const allowed = await authorize(this.deps, command.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadRule(this.deps.rules, productId, command.ruleId);
    if (loaded.isErr()) return loaded;
    const bounds = pageBounds(command);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const rows = await this.deps.runs.pageOf(loaded.unwrap().id, { limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    const page = pageOf(rows, bounds.limit);
    const tickets = await this.deps.tickets.readableOf(command.actor, [...new Set(page.items.map((run) => run.ticketId))]);
    const items = page.items.map((run) => {
      const ticket = tickets.get(run.ticketId);
      return { ...run, ticket: ticket === undefined ? null : { number: ticket.number, subject: ticket.subject, ...(ticket.contentWithheld === undefined ? {} : { contentWithheld: true as const }) } };
    });
    return Ok({ items, nextCursor: page.nextCursor });
  }
}

/** ADR-0085 §5: the name behind each rule id, for any agent with a role in the product (the activity and the thread resolve ids, never the admin API). */
export class ListAutomationRuleLabels {
  constructor(
    private readonly rules: AutomationRuleRepository,
    private readonly products: AutomationProductDirectory,
    private readonly members: ProductMemberReadPolicy,
  ) {}

  /** Policy first; then, as for the administration, a role naming a product the organization does not have finds nothing (ADR-0030). */
  async execute(query: ProductCommand): Promise<Result<AutomationRuleLabelList, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonical(query.productId);
    const allowed = this.members.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    if (!(await this.products.productExists(productId))) return Err(new ProductNotFoundError(productId));
    const live = (await this.rules.listByProduct(productId)).map((rule) => ({ id: rule.id, name: rule.toSnapshot().name }));
    // A deleted rule keeps its name in the history (§5): its tombstone, after the live rules (an id is never both).
    const known = new Set(live.map((row) => row.id));
    const deleted = (await this.rules.listDeletedLabels(productId)).filter((row) => !known.has(row.id));
    return Ok({ items: [...live, ...deleted] });
  }
}
