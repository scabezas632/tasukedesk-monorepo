import { ref, watch, type Ref } from 'vue';
import type { AutomationRule, AutomationRuleCreated, AutomationRuleList, AutomationRuleListItem, AutomationRuleTrial, AutomationStatusCheck, AutomationVersion, CheckAutomationStatusRequest } from '@tasuke/sdk';
import type { TryAutomationRuleRequest, UpdateAutomationRuleRequest } from '@tasuke/sdk';
import type { RuleDraft } from '../utils/automation-rule-draft';
import { draftToCreate, draftToUpdate } from '../utils/automation-rule-draft';
import { isStatusAction } from '../utils/automation-status-check';
import type { StatusCheckScope, StatusDoubt } from '../utils/automation-status-check';
import { problemCode } from '../utils/problem';

export type AutomationOutcome = { ok: true } | { ok: false; code?: string };

/** The parts of a rule, saved or not, that decide what it does to a ticket (ADR-0148 §4). */
export type TriedRule = Pick<AutomationRule, 'trigger' | 'conditions' | 'actions'>;
export type AutomationTrialOutcome = { ok: true; trial: AutomationRuleTrial } | { ok: false; code: string };
/** The code of a trial that was not asked for: the rule lacks something the form already says. */
export const INCOMPLETE_RULE = 'INCOMPLETE_RULE';

export interface AutomationRuleActions {
  enable(ruleId: string): Promise<AutomationOutcome>;
  disable(ruleId: string): Promise<AutomationOutcome>;
  create(draft: RuleDraft): Promise<AutomationOutcome & { id?: string }>;
  update(ruleId: string, draft: RuleDraft, expectedVersion: number): Promise<AutomationOutcome>;
  remove(ruleId: string): Promise<AutomationOutcome>;
  reorder(ruleIds: readonly string[]): Promise<AutomationOutcome>;
  /** ADR-0144 §4: what to warn about before saving or turning on a rule; `undefined` when its status action works, or it has none. It never fails. */
  checkStatus(rule: StatusCheckScope): Promise<StatusDoubt | undefined>;
  /** ADR-0148 §4: what the rule would do to the ticket with that number. It changes nothing, so the list is not read again. */
  /** ADR-0154 §6: `originState`, for a rule by «Termina el ticket de origen», is the state the tried origin ticket ended in. */
  /** ADR-0151 §4: `internalRequestProductId`, for a rule by «Se abre una solicitud interna», is the product the tried request went to. */
  /** ADR-0149 §4: `escalationTeamId`, for a rule by «Se deriva a un equipo», is the team the tried escalation reached. */
  tryRule(ticketNumber: string, rule: TriedRule, escalationTeamId?: string, internalRequestProductId?: string, originState?: TryAutomationRuleRequest['originState']): Promise<AutomationTrialOutcome>;
}

/**
 * The automation rules of a product (ADR-0085 §7, §10): read through the BFF, enable and disable for its PRODUCT_ADMIN. Creating, editing and reordering stay on the page that owns the list.
 */
export function useAutomationRules(productId: Ref<string | undefined>, active: Ref<boolean> = ref(true)) {
  const api = useApi();
  const items = ref<readonly AutomationRuleListItem[]>([]);
  const orderVersion = ref(0);
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const code = ref<string>();
  let generation = 0;
  /** The product whose list is on screen: reading it again keeps it there (no spinner, the panel stays mounted). */
  let shown: string | undefined;

  const refresh = async (): Promise<void> => {
    const product = productId.value;
    const mine = ++generation;
    if (product === undefined) {
      items.value = [];
      orderVersion.value = 0;
      status.value = 'idle';
      shown = undefined;
      return;
    }
    const background = status.value === 'ready' && shown === product;
    if (!background) {
      status.value = 'loading';
      shown = undefined;
    }
    code.value = undefined;
    try {
      const list = await api<AutomationRuleList>(`/api/products/${product}/automation-rules`);
      if (mine !== generation) return;
      items.value = list.items;
      orderVersion.value = list.version;
      status.value = 'ready';
      shown = product;
    } catch (error) {
      if (mine !== generation) return;
      code.value = problemCode(error);
      if (background) return;
      status.value = 'error';
    }
  };

  watch([productId, active], () => {
    if (!active.value) {
      generation++;
      shown = undefined;
      items.value = [];
      orderVersion.value = 0;
      status.value = 'idle';
      code.value = undefined;
      return;
    }
    void refresh();
  }, { immediate: true });

  /** A refused change (a conflict, a rule removed meanwhile) means the list on screen may be stale: read it again before reporting the failure. */
  const fail = async (error: unknown): Promise<AutomationOutcome> => {
    await refresh();
    return { ok: false, code: problemCode(error) };
  };

  const mutateToggle = async (ruleId: string, on: boolean): Promise<AutomationOutcome> => {
    if (productId.value === undefined) return { ok: false, code: 'UNKNOWN' };
    try {
      await api(`/api/products/${productId.value}/automation-rules/${ruleId}/${on ? 'enable' : 'disable'}`, { method: 'POST' });
      await refresh();
      return { ok: true };
    } catch (error) {
      return fail(error);
    }
  };

  const mutate = async (run: () => Promise<unknown>): Promise<AutomationOutcome> => {
    if (productId.value === undefined) return { ok: false, code: 'UNKNOWN' };
    try {
      await run();
      await refresh();
      return { ok: true };
    } catch (error) {
      return fail(error);
    }
  };

  const actions: AutomationRuleActions = {
    enable: (ruleId) => mutateToggle(ruleId, true),
    disable: (ruleId) => mutateToggle(ruleId, false),
    create: async (draft) => {
      const product = productId.value;
      if (product === undefined) return { ok: false, code: 'UNKNOWN' };
      try {
        const created = await api<AutomationRuleCreated>(`/api/products/${product}/automation-rules`, {
          method: 'POST',
          body: draftToCreate(draft),
        });
        await refresh();
        return { ok: true, id: created.id };
      } catch (error) {
        return fail(error);
      }
    },
    update: async (ruleId, draft, expectedVersion) =>
      mutate(() =>
        api(`/api/products/${productId.value}/automation-rules/${ruleId}`, {
          method: 'PUT',
          body: draftToUpdate(draft, expectedVersion) satisfies UpdateAutomationRuleRequest,
        }),
      ),
    remove: (ruleId) =>
      mutate(() => api(`/api/products/${productId.value}/automation-rules/${ruleId}`, { method: 'DELETE' })),
    reorder: async (ruleIds) => {
      const product = productId.value;
      if (product === undefined) return { ok: false, code: 'UNKNOWN' };
      const version = orderVersion.value;
      return mutate(() =>
        api<AutomationVersion>(`/api/products/${product}/automation-rules/reorder`, {
          method: 'POST',
          body: { ruleIds: [...ruleIds], expectedVersion: version },
        }),
      );
    },
    checkStatus: async ({ trigger, conditions, actions: list }) => {
      const action = list.find(isStatusAction);
      if (action === undefined) return undefined;
      try {
        const { works, reason } = await api<AutomationStatusCheck>(`/api/products/${productId.value}/automation-rules/status-check`, {
          method: 'POST',
          body: { trigger, conditions, action } satisfies CheckAutomationStatusRequest,
        });
        return works ? undefined : (reason ?? 'CHECK_FAILED');
      } catch {
        return 'CHECK_FAILED';
      }
    },
    tryRule: async (ticketNumber, { trigger, conditions, actions: list }, escalationTeamId, internalRequestProductId, originState) => {
      try {
        const trial = await api<AutomationRuleTrial>(`/api/products/${productId.value}/automation-rules/trial`, {
          method: 'POST',
          body: { ticketNumber, rule: { trigger, conditions, actions: list }, ...(escalationTeamId === undefined ? {} : { escalationTeamId }), ...(internalRequestProductId === undefined ? {} : { internalRequestProductId }), ...(originState === undefined ? {} : { originState }) } satisfies TryAutomationRuleRequest,
        });
        return { ok: true, trial };
      } catch (error) {
        return { ok: false, code: problemCode(error) };
      }
    },
  };

  return { items, orderVersion, status, code, refresh, actions };
}
