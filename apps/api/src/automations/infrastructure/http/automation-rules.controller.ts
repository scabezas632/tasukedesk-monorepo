import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  automationRuleCreatedSchema,
  automationRuleLabelListSchema,
  automationRuleListSchema,
  automationRuleRunListSchema,
  automationRuleSchema,
  automationRuleTrialSchema,
  automationStatusCheckSchema,
  automationVersionSchema,
  checkAutomationStatusRequestSchema,
  createAutomationRuleRequestSchema,
  listAutomationRuleRunsQuerySchema,
  reorderAutomationRulesRequestSchema,
  tryAutomationRuleRequestSchema,
  updateAutomationRuleRequestSchema,
} from '@tasuke/contracts';
import type { AutomationRule, AutomationRuleCreated, AutomationRuleLabelList, AutomationRuleList, AutomationRuleListItem, AutomationRuleRunList, AutomationRuleTrial, AutomationStatusCheck, AutomationVersion, CheckAutomationStatusRequest, CreateAutomationRuleRequest, ReorderAutomationRulesRequest, TryAutomationRuleRequest, UpdateAutomationRuleRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import {
  CreateAutomationRule,
  DeleteAutomationRule,
  DisableAutomationRule,
  EnableAutomationRule,
  GetAutomationRule,
  ListAutomationRuleLabels,
  ListAutomationRuleRuns,
  ListAutomationRules,
  ReorderAutomationRules,
  UpdateAutomationRule,
} from '../../application/automation-rule-administration.js';
import type { AutomationRuleListItem as AutomationRuleListView, AutomationRuleView } from '../../application/automation-rule-administration.js';
import { CheckStatusAction } from '../../application/check-status-action.js';
import { TryAutomationRule } from '../../application/try-automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';

/** The ids in a path: any text up to a bound. What is not an id of a rule of the product is a 404 `AUTOMATION_RULE_NOT_FOUND`, never repeated. */
const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
const rulePath = z.object({ productId: z.string().min(1).max(100), ruleId: z.string().min(1).max(100) });
type RulePath = z.infer<typeof rulePath>;
type RunsQuery = z.infer<typeof listAutomationRuleRunsQuerySchema>;

/** The wire shape of a rule: plain JSON copies, dates as ISO text. The response schema is an allowlist, so the shapes cannot drift apart unnoticed. */
const toWire = (view: AutomationRuleView): AutomationRule => JSON.parse(JSON.stringify(view)) as AutomationRule;
const toListItem = (view: AutomationRuleListView): AutomationRuleListItem => JSON.parse(JSON.stringify(view)) as AutomationRuleListItem;

/** The definition in a request, as the domain reads it (it validates every part again and names the one it refuses). */
const definitionOf = (body: CreateAutomationRuleRequest | UpdateAutomationRuleRequest): AutomationRuleDefinition => ({
  name: body.name,
  trigger: body.trigger,
  conditions: body.conditions,
  actions: body.actions,
  stopProcessing: body.stopProcessing,
});

/**
 * The automation rules of a product over HTTP (ADR-0085 §7, §10, ADR-0016): an adapter that turns a request into a command with an identified actor (golden rule
 * 3) and an `Err` into a problem. Agents only (a Tasuke access token); who may is the use cases' (golden rule 9): the PRODUCT_ADMIN of the product, 403 to anybody
 * else whether the product exists or not. Nothing here runs a rule.
 */
@Controller({ path: 'products', version: '1' })
@UseGuards(AgentAuthGuard)
export class AutomationRulesController {
  constructor(
    private readonly listAutomationRules: ListAutomationRules,
    private readonly listAutomationRuleLabels: ListAutomationRuleLabels,
    private readonly getAutomationRule: GetAutomationRule,
    private readonly createAutomationRule: CreateAutomationRule,
    private readonly updateAutomationRule: UpdateAutomationRule,
    private readonly enableAutomationRule: EnableAutomationRule,
    private readonly disableAutomationRule: DisableAutomationRule,
    private readonly deleteAutomationRule: DeleteAutomationRule,
    private readonly reorderAutomationRules: ReorderAutomationRules,
    private readonly listAutomationRuleRuns: ListAutomationRuleRuns,
    private readonly checkStatusAction: CheckStatusAction,
    private readonly tryAutomationRule: TryAutomationRule,
  ) {}

  /** Every rule of the product in the order they apply, each with its `position` and when it last applied (`lastRanAt`, ADR-0148), and the `version` of that order (what a reorder names). */
  @Get(':productId/automation-rules')
  @ApiOk(automationRuleListSchema)
  @ApiProblems(401, 403, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<AutomationRuleList> {
    const list = orProblem(await this.listAutomationRules.execute({ actor, productId: path.productId }));
    return { items: list.items.map(toListItem), version: list.version };
  }

  /** The id and name of each rule of the product, for agents who work in it (ADR-0085 §5). */
  @Get(':productId/automation-rules/labels')
  @ApiOk(automationRuleLabelListSchema)
  @ApiProblems(401, 403, 500)
  async labels(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<AutomationRuleLabelList> {
    return orProblem(await this.listAutomationRuleLabels.execute({ actor, productId: path.productId }));
  }

  /**
   * A new rule, last in the product's list, off unless `enabled` (ADR-0085 §1-§3). 422 `INVALID_AUTOMATION_RULE` names the part (`field`) and why (`reason`); a
   * reference the product does not have is a 422 with its own code (`AUTOMATION_RULE_TOPIC_UNAVAILABLE`, `_STATUS_`, `_AGENT_`, `_TEAM_`, `_QUICK_REPLY_`, `_TAG_`, `_ALIAS_UNAVAILABLE`).
   */
  @Post(':productId/automation-rules')
  @ApiOk(automationRuleCreatedSchema, { status: 201, description: 'The rule was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: createAutomationRuleRequestSchema }) body: CreateAutomationRuleRequest, @CurrentActor() actor: AgentActorRef): Promise<AutomationRuleCreated> {
    const { ruleId, version } = orProblem(await this.createAutomationRule.execute({ actor, productId: path.productId, enabled: body.enabled ?? false, rule: definitionOf(body) }));
    return { id: ruleId, version };
  }

  /** ADR-0085 §4, §7: the whole new order of the product's rules at the version the admin saw. 409 `CONCURRENT_MODIFICATION`, 422 `AUTOMATION_RULE_ORDER_MISMATCH`. */
  @Post(':productId/automation-rules/reorder')
  @HttpCode(200)
  @ApiOk(automationVersionSchema, { description: 'The rules apply in that order' })
  @ApiProblems(401, 403, 409, 422, 500)
  async reorder(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: reorderAutomationRulesRequestSchema }) body: ReorderAutomationRulesRequest, @CurrentActor() actor: AgentActorRef): Promise<AutomationVersion> {
    return orProblem(await this.reorderAutomationRules.execute({ actor, productId: path.productId, ruleIds: body.ruleIds, expectedVersion: body.expectedVersion }));
  }

  /**
   * ADR-0144 §4: whether the status action of a rule, saved or not, works from some status in the current version of the flow, and if from none, why. It writes
   * nothing, and neither saving nor enabling a rule asks it: an admin may write the rule before publishing the flow.
   */
  @Post(':productId/automation-rules/status-check')
  @HttpCode(200)
  @ApiOk(automationStatusCheckSchema, { description: 'Whether the status action works' })
  @ApiProblems(401, 403, 404, 422, 500)
  async checkStatus(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: checkAutomationStatusRequestSchema }) body: CheckAutomationStatusRequest, @CurrentActor() actor: AgentActorRef): Promise<AutomationStatusCheck> {
    return orProblem(await this.checkStatusAction.execute({ actor, productId: path.productId, scope: body }));
  }

  /**
   * ADR-0148 §4, «Probar con un ticket»: whether a rule, saved or not, applies to a ticket as it is now, which condition fails and what each action would do. It
   * changes, sends and logs nothing. 404 `AUTOMATION_TRIAL_TICKET_NOT_FOUND` for a number that is not of a ticket of the product the admin reads, or of a
   * discarded one; 422 `INVALID_AUTOMATION_RULE` for a rule that could not be saved. A name is not asked. ADR-0149 §4: a rule by «Se deriva a un equipo» is
   * tried as if the ticket had just reached `escalationTeamId`. ADR-0151 §4: a rule by «Se abre una solicitud interna» is tried as if the ticket had just
   * opened a request to `internalRequestProductId`. ADR-0154 §6: one by «Termina el ticket de origen» as if its origin ticket had just ended in `originState`; on a ticket not opened by an
   * internal request the answer says the trigger never runs on it (`reason`).
   */
  @Post(':productId/automation-rules/trial')
  @HttpCode(200)
  @ApiOk(automationRuleTrialSchema, { description: 'What the rule would do to the ticket' })
  @ApiProblems(401, 403, 404, 422, 500)
  async trial(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: tryAutomationRuleRequestSchema }) body: TryAutomationRuleRequest, @CurrentActor() actor: AgentActorRef): Promise<AutomationRuleTrial> {
    const { ticketNumber, rule, escalationTeamId, internalRequestProductId, originState } = body;
    const tried = orProblem(
      await this.tryAutomationRule.execute({
        actor,
        productId: path.productId,
        ticketNumber,
        rule,
        ...(escalationTeamId === undefined ? {} : { escalationTeamId }),
        ...(internalRequestProductId === undefined ? {} : { internalRequestProductId }),
        ...(originState === undefined ? {} : { originState }),
      }),
    );
    return JSON.parse(JSON.stringify(tried)) as AutomationRuleTrial;
  }

  @Get(':productId/automation-rules/:ruleId')
  @ApiOk(automationRuleSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: rulePath }) path: RulePath, @CurrentActor() actor: AgentActorRef): Promise<AutomationRule> {
    return toWire(orProblem(await this.getAutomationRule.execute({ actor, productId: path.productId, ruleId: path.ruleId })));
  }

  /**
   * ADR-0085 §7: a page of the rule's history, newest first: when it ran, on which ticket, on what event and what each action did (`DONE`, `UNCHANGED`, or
   * `REFUSED` with its code), with the value a field had and the one it got (ADR-0148). The `ticket` is named only to who reads it. 422 `INVALID_LIST_QUERY` for a limit or a cursor that cannot exist.
   */
  @Get(':productId/automation-rules/:ruleId/runs')
  @ApiOk(automationRuleRunListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async runs(@Param({ schema: rulePath }) path: RulePath, @Query({ schema: listAutomationRuleRunsQuerySchema }) query: RunsQuery, @CurrentActor() actor: AgentActorRef): Promise<AutomationRuleRunList> {
    const page = orProblem(await this.listAutomationRuleRuns.execute({ actor, productId: path.productId, ruleId: path.ruleId, ...(query.limit === undefined ? {} : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }));
    return {
      items: page.items.map((run) => ({ id: run.id, ticketId: run.ticketId, ticket: run.ticket, event: run.event, ranAt: run.ranAt.toISOString(), actions: run.actions.map((action) => ({ ...action })) })),
      nextCursor: page.nextCursor,
    };
  }

  /** Replaces the whole definition at `expectedVersion` (409 `CONCURRENT_MODIFICATION` for another); answers the next version. Whether it runs and its place do not change. */
  @Put(':productId/automation-rules/:ruleId')
  @ApiOk(automationVersionSchema, { description: 'The rule has that definition' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(@Param({ schema: rulePath }) path: RulePath, @Body({ schema: updateAutomationRuleRequestSchema }) body: UpdateAutomationRuleRequest, @CurrentActor() actor: AgentActorRef): Promise<AutomationVersion> {
    return orProblem(await this.updateAutomationRule.execute({ actor, productId: path.productId, ruleId: path.ruleId, expectedVersion: body.expectedVersion, rule: definitionOf(body) }));
  }

  /** ADR-0085 §7: the rule runs. Idempotent. */
  @Post(':productId/automation-rules/:ruleId/enable')
  @ApiNoContent({ description: 'The rule is on' })
  @ApiProblems(401, 403, 404, 409, 500)
  async enable(@Param({ schema: rulePath }) path: RulePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.enableAutomationRule.execute({ actor, productId: path.productId, ruleId: path.ruleId }));
  }

  /** ADR-0085 §7: the rule stops running; it keeps its definition and its place. Idempotent. */
  @Post(':productId/automation-rules/:ruleId/disable')
  @ApiNoContent({ description: 'The rule is off' })
  @ApiProblems(401, 403, 404, 409, 500)
  async disable(@Param({ schema: rulePath }) path: RulePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disableAutomationRule.execute({ actor, productId: path.productId, ruleId: path.ruleId }));
  }

  /** ADR-0085 §7: the definitive delete; the other rules keep their order. */
  @Delete(':productId/automation-rules/:ruleId')
  @ApiNoContent({ description: 'The rule is deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: rulePath }) path: RulePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteAutomationRule.execute({ actor, productId: path.productId, ruleId: path.ruleId }));
  }
}
