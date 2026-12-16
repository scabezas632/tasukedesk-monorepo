<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AutomationRuleTrial, TryAutomationRuleRequestOriginState } from '@tasuke/sdk';
import type { AutomationTrialOutcome, TriedRule } from '../../composables/useAutomationRules';
import { INCOMPLETE_RULE } from '../../composables/useAutomationRules';
import type { RunWords } from '../../utils/automation-rule-runs';
import type { RuleNames } from '../../utils/automation-rule-sentence';
import { sayTrial } from '../../utils/automation-rule-trial';
import { problemMessageKey } from '../../utils/problem';
import AutomationActionResult from './AutomationActionResult.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * «Probar con un ticket» (ADR-0148 §4): which condition of the rule fails on a ticket and what the rule would do to it, without touching it. `rule` is what the form has now, saved or
 * not, and `attempt` asks the API. What was found is for the rule that was tried: once it changes, the answer goes.
 */
const props = defineProps<{ rule: TriedRule; names: RuleNames; attempt: (ticketNumber: string, escalationTeamId?: string, internalRequestProductId?: string, originState?: OriginState) => Promise<AutomationTrialOutcome> }>();
const { t, te, locale } = useI18n();
const words = computed((): RunWords => ({ t: (key, params) => t(key, params ?? {}), te: (key) => te(key), locale: locale.value }));

/** ADR-0149 §4: for a rule by «Se deriva a un equipo», the team the tried escalation reached; it starts as the team the rule names with «es». */
const escalates = computed(() => props.rule.trigger.type === 'EVENT' && props.rule.trigger.event === 'ESCALATED_TO_TEAM');
const teamOptions = computed(() => props.names.lookup.teams().map((team) => ({ value: team.id, label: team.name })));
const namedTeam = computed((): string => {
  const named = [...props.rule.conditions.all, ...props.rule.conditions.any].find((condition) => condition.field === 'ESCALATION_TEAM' && condition.operator === 'IS')?.value;
  return typeof named === 'string' ? named : '';
});
const escalationTeam = ref(namedTeam.value);
watch(namedTeam, (team) => (escalationTeam.value = team));

/** ADR-0151 §4: for a rule by «Se abre una solicitud interna», the product the tried request went to; it starts as the product the rule names with «es». */
const requests = computed(() => props.rule.trigger.type === 'EVENT' && props.rule.trigger.event === 'INTERNAL_REQUEST_OPENED');
const productOptions = computed(() => (props.names.products ?? []).map((product) => ({ value: product.id, label: product.name })));
const namedProduct = computed((): string => {
  const named = [...props.rule.conditions.all, ...props.rule.conditions.any].find((condition) => condition.field === 'INTERNAL_REQUEST_PRODUCT' && condition.operator === 'IS')?.value;
  return typeof named === 'string' ? named : '';
});
const requestProduct = ref(namedProduct.value);
watch(namedProduct, (product) => (requestProduct.value = product));

/** ADR-0154 §6: for a rule by «Termina el ticket de origen», the state the tried origin ticket ended in (optional); it starts as the state the rule names with «es». */
type OriginState = TryAutomationRuleRequestOriginState;
const ORIGIN_STATES: readonly OriginState[] = ['SOLVED', 'CLOSED', 'DISCARDED'];
const ends = computed(() => props.rule.trigger.type === 'EVENT' && props.rule.trigger.event === 'ORIGIN_TICKET_ENDED');
const originStateOptions = computed(() => [{ value: '', label: t('config.automations.trial.originStateNone') }, ...ORIGIN_STATES.map((value) => ({ value, label: t(`config.automations.conditions.originState.${value}`) }))]);
const namedState = computed((): string => {
  const named = [...props.rule.conditions.all, ...props.rule.conditions.any].find((condition) => condition.field === 'ORIGIN_TICKET_STATE' && condition.operator === 'IS')?.value;
  return typeof named === 'string' ? named : '';
});
const originState = ref(namedState.value);
watch(namedState, (state) => (originState.value = state));

const number = ref('');
const numberError = ref<string>();
const notice = ref<string>();
const busy = ref(false);
/** The rule changed after it was tried, or while it was. */
const changed = ref(false);
const found = ref<{ trial: AutomationRuleTrial; rule: TriedRule; at: number }>();
const said = computed(() => (found.value === undefined ? undefined : sayTrial(found.value.rule, found.value.trial, props.names, words.value, found.value.at)));
const verdict = computed(() => {
  if (found.value !== undefined) return t(`config.automations.trial.${found.value.trial.applies ? 'applies' : 'appliesNot'}`);
  return changed.value ? t('config.automations.trial.changed') : '';
});
/** What the answer does not say: nothing was done, and what it left out or took for granted. */
const scope = computed(() => [t('config.automations.trial.only'), t('config.automations.trial.scope'), said.value?.supposes].filter((sentence) => sentence !== undefined).join(' '));

watch(number, () => (numberError.value = undefined));
/** The answer was for the team that was asked: another team drops it, whether shown or still on its way (ADR-0149 §4). */
let asked = 0;
watch([escalationTeam, requestProduct, originState], () => {
  asked += 1;
  found.value = undefined;
  notice.value = undefined;
});
watch(
  () => JSON.stringify(props.rule),
  () => {
    changed.value ||= found.value !== undefined || busy.value;
    found.value = undefined;
    notice.value = undefined;
  },
);

async function run(): Promise<void> {
  if (busy.value) return;
  const ticketNumber = number.value.trim();
  found.value = undefined;
  notice.value = undefined;
  changed.value = false;
  if (ticketNumber === '') {
    numberError.value = t('config.automations.trial.numberMissing');
    return;
  }
  const { rule } = props;
  const question = (asked += 1);
  busy.value = true;
  try {
    const outcome = await props.attempt(ticketNumber, escalates.value && escalationTeam.value !== '' ? escalationTeam.value : undefined, requests.value && requestProduct.value !== '' ? requestProduct.value : undefined, ends.value && ORIGIN_STATES.includes(originState.value as OriginState) ? (originState.value as OriginState) : undefined);
    if (changed.value || question !== asked) return;
    if (outcome.ok) found.value = { trial: outcome.trial, rule, at: Date.now() };
    else if (outcome.code === 'AUTOMATION_TRIAL_TICKET_NOT_FOUND') numberError.value = t('errors.AUTOMATION_TRIAL_TICKET_NOT_FOUND');
    else notice.value = t(outcome.code === INCOMPLETE_RULE ? 'config.automations.trial.incomplete' : problemMessageKey(outcome.code, (key) => te(key)));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    class="trial"
    data-part="rule-trial"
  >
    <p class="trial__hint">
      {{ t('config.automations.trial.hint') }}
    </p>
    <div
      v-if="escalates"
      class="trial__team"
      data-part="trial-escalation-team"
    >
      <UiSelect
        v-model="escalationTeam"
        :label="t('config.automations.trial.escalatedTo')"
        :placeholder="t('config.automations.trial.escalatedToNone')"
        :options="teamOptions"
      />
    </div>
    <div
      v-if="requests"
      class="trial__team"
      data-part="trial-internal-request-product"
    >
      <UiSelect
        v-model="requestProduct"
        :label="t('config.automations.trial.requestTo')"
        :placeholder="t('config.automations.trial.requestToNone')"
        :options="productOptions"
      />
    </div>
    <div
      v-if="ends"
      class="trial__team"
      data-part="trial-origin-state"
    >
      <UiSelect
        v-model="originState"
        :label="t('config.automations.trial.originState')"
        :options="originStateOptions"
      />
    </div>
    <div class="trial__ask">
      <!-- Enter tries the rule: the field lives in the form that saves it. -->
      <UiInput
        v-model="number"
        :label="t('config.automations.trial.number')"
        :hint="t('config.automations.trial.numberHint')"
        :error="numberError"
        autocomplete="off"
        @keydown.enter.prevent="run"
      />
      <UiButton
        type="button"
        variant="secondary"
        class="trial__run"
        data-part="trial-run"
        :busy="busy"
        @click="run"
      >
        {{ t('config.automations.trial.run') }}
      </UiButton>
    </div>
    <UiNotice
      v-if="notice"
      tone="error"
      data-part="trial-error"
    >
      {{ notice }}
    </UiNotice>

    <p
      v-if="found"
      class="trial__ticket"
      data-part="trial-ticket"
    >
      <strong>{{ found.trial.ticket.number }}</strong> · {{ found.trial.ticket.subject ?? t('tickets.related.noSubject') }}
    </p>
    <p
      role="status"
      class="trial__verdict"
    >
      {{ verdict }}
    </p>
    <p
      v-if="found?.trial.reason === 'TRIGGER_NEVER_RUNS_ON_TICKET'"
      data-part="trial-never-runs"
    >
      {{ t('config.automations.trial.neverRuns', { event: t('config.automations.eventName.ORIGIN_TICKET_ENDED') }) }}
    </p>
    <template v-if="said">
      <ul
        v-if="said.actions.length > 0"
        class="trial__list"
      >
        <li
          v-for="(action, index) in said.actions"
          :key="index"
          data-part="trial-action"
        >
          <strong class="trial__word">{{ t(`config.automations.trial.outcome.${action.outcome}`) }}</strong>
          <AutomationActionResult :said="action" />
        </li>
      </ul>
      <template v-if="said.checks.length > 0">
        <h3>{{ t('config.automations.trial.conditions') }}</h3>
        <ul class="trial__list">
          <li
            v-for="(check, index) in said.checks"
            :key="index"
            :class="{ 'trial__stops': check.stops }"
            data-part="trial-check"
          >
            <strong class="trial__word">{{ t(`config.automations.trial.${check.holds ? 'holds' : 'fails'}`) }}</strong>
            <span>{{ check.text }} <span class="trial__actual">{{ t('config.automations.trial.actual', { value: check.actual }) }}</span></span>
          </li>
        </ul>
      </template>
    </template>
    <p
      class="trial__hint"
      data-part="trial-scope"
    >
      {{ scope }}
    </p>
  </div>
</template>

<style scoped>
.trial {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.trial p,
.trial h3 {
  margin: 0;
  text-wrap: pretty;
}
.trial h3 {
  margin-block-start: var(--space-2);
  font-size: var(--text-md);
}
.trial__hint,
.trial__actual {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.trial__actual {
  display: block;
}
/* A column flex: a flex-basis here would be a height, so the width is capped instead. */
.trial__team {
  max-inline-size: 20rem;
}
.trial__ask {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.trial__ask > :first-child {
  flex: 0 1 20rem;
}
/* Beside the field, whatever hint or error is under it: past its label (UiInput). */
.trial__run {
  flex: none;
  margin-block-start: calc(1.5rem + var(--space-1));
}
.trial__ticket {
  overflow-wrap: anywhere;
}
.trial__verdict {
  font-weight: 600;
}
/* Empty, it stays in the page (a status that appears with its words may not be announced) and takes no room. */
.trial__verdict:empty {
  margin-block-start: calc(-1 * var(--space-3));
}
.trial__list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}
.trial__list li {
  display: grid;
  grid-template-columns: 6.5rem minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  padding: var(--space-2) var(--space-3);
  overflow-wrap: anywhere;
}
.trial__list li + li {
  border-block-start: 1px solid var(--color-line);
}
.trial__stops {
  background: var(--color-error-bg);
}
.trial__word {
  font-weight: 600;
}
</style>
