<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import type { AutomationAction, AutomationRule, TryAutomationRuleRequest } from '@tasuke/sdk';
import { INCOMPLETE_RULE } from '../../composables/useAutomationRules';
import type { AutomationRuleActions, AutomationTrialOutcome } from '../../composables/useAutomationRules';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { useProductAliases } from '../../composables/useProductAliases';
import { useProductSla } from '../../composables/useProductSla';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import { draftToTrigger, ruleDraftIssues } from '../../utils/automation-rule-draft';
import type { RuleDraft, RuleDraftPlace, RuleDraftValidationIssue } from '../../utils/automation-rule-draft';
import { automationRuleSteps, customerSees, sayAutomationRule } from '../../utils/automation-rule-sentence';
import type { RuleNames, RuleWords } from '../../utils/automation-rule-sentence';
import { groupAutomationRules, rulesAfter } from '../../utils/automation-rules';
import type { StatusDoubt } from '../../utils/automation-status-check';
import type { Lookup } from '../../utils/directory';
import { startingAction } from '../../utils/automation-rule-actions';
import { problemMessageKey } from '../../utils/problem';
import AutomationRuleActionEditor from './AutomationRuleActionEditor.vue';
import AutomationRuleActionPicker from './AutomationRuleActionPicker.vue';
import AutomationRuleAfterEditor from './AutomationRuleAfterEditor.vue';
import AutomationRuleConditionsEditor from './AutomationRuleConditionsEditor.vue';
import AutomationRuleSteps from './AutomationRuleSteps.vue';
import AutomationRuleTrial from './AutomationRuleTrial.vue';
import AutomationRuleTriggerEditor from './AutomationRuleTriggerEditor.vue';
import AutomationStatusWarning from './AutomationStatusWarning.vue';
import UiButton from '../ui/UiButton.vue';
import { useInternalRequestProducts } from '../../utils/internal-request-products';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * The form to create or change one automation rule (ADR-0085 §7), in steps: when, if, each action and what comes after. The steps say the whole rule; the detail of the chosen one is beside them. Every detail
 * stays in the form, hidden while another one is open, so nothing typed is lost on the way.
 */
const props = defineProps<{
  draft: RuleDraft;
  /** The step the form opens at: the first one, unless the rule starts with something asked for, or changed (ADR-0145 §4), in another. An action is named by its place. */
  step?: 'when' | 'if' | `action-${number}`;
  productId: string;
  /** For the example of a notice to the customer. */
  productName?: string;
  lookup: Lookup;
  /** The rule being changed and the version it was read at; absent for a new rule. */
  editing?: { ruleId: string; version: number };
  actions: AutomationRuleActions;
  /** The rules of the product in their order, to name the ones that come after this one. */
  rules?: readonly AutomationRule[];
  /** ADR-0134 §3: the logged-in agent, who goes first in the agent choices of the conditions and the actions. */
  meId?: string;
}>();
/** `update:dirty`: whether the form holds changes that were not saved. */
const emit = defineEmits<{ done: []; cancel: []; 'update:dirty': [dirty: boolean] }>();
const { t, te, locale } = useI18n();
// ADR-0116 §14: the alias condition offers the aliases of the product groups that point at this product.
const { aliases, status: aliasesStatus } = useProductAliases(computed(() => props.productId));
// ADR-0118 §13: the product's custom fields, for the conditions and the placeholders of the templates; none while (or if) the catalog cannot be read.
const fieldCatalog = useTicketFieldCatalog(computed(() => props.productId));
const customFields = computed(() => fieldCatalog.value?.fields ?? []);
// ADR-0135 §4: whether the product's SLA measures the first response, for the warning on a condition about its clock; measured while (or if) it cannot be read.
const measureFirstResponse = useProductSla(computed(() => props.productId));

const cloneDraft = (draft: RuleDraft): RuleDraft => JSON.parse(JSON.stringify(draft)) as RuleDraft;
const form = ref<RuleDraft>(cloneDraft(props.draft));
/** What was opened, to tell whether anything changed: a change that was undone is none. */
const opened = JSON.stringify(form.value);
const saved = ref(false);
const dirty = computed(() => !saved.value && JSON.stringify(form.value) !== opened);
watch(dirty, (unsaved) => emit('update:dirty', unsaved), { flush: 'sync' });
onBeforeUnmount(() => emit('update:dirty', false));
// ADR-0151 §2: the products a request may go to, for the condition on the product of the request and for the trial; read once the rule runs on an internal request or already tests one.
const testsRequestProduct = computed(() => form.value.trigger.kind === 'EVENT' && form.value.trigger.event === 'INTERNAL_REQUEST_OPENED' || [...form.value.conditions.all, ...form.value.conditions.any].some(({ field }) => field === 'INTERNAL_REQUEST_PRODUCT'));
const requestProducts = useInternalRequestProducts(computed(() => props.productId), testsRequestProduct);
const busy = ref(false);
const notice = ref<string>();

/** The rule as the form has it now, in words. */
const names = computed((): RuleNames => ({ lookup: props.lookup, aliases: aliasesStatus.value === 'ready' ? aliases.value : undefined, customFields: fieldCatalog.value?.fields, products: requestProducts.value }));
const words = computed((): RuleWords => ({ t: (key, params) => t(key, params ?? {}), locale: locale.value }));
const said = computed(() => ({ trigger: draftToTrigger(form.value.trigger), conditions: form.value.conditions, actions: form.value.actions }));
const sentence = computed(() => [sayAutomationRule(said.value, names.value, words.value), ...(form.value.stopProcessing ? [t('config.automations.stops.title')] : [])].join(' '));
const steps = computed(() => automationRuleSteps(said.value, names.value, words.value));

/** The rules a ticket reaches after this one, by name. A new rule goes last, so there is none. */
const next = computed((): string[] => {
  const id = props.editing?.ruleId;
  const rules = (props.rules ?? []).map((rule) => (rule.id === id ? { ...rule, trigger: said.value.trigger } : rule));
  const group = groupAutomationRules(rules).find((one) => one.rules.some((rule) => rule.id === id));
  return id === undefined || group === undefined ? [] : rulesAfter(group.rules, id).map((rule) => rule.name);
});

/**
 * A client-side key per action, in the order of `form.actions`. Removing an action from the middle must not hand its editor, with whatever it holds of its
 * own, to the action that slides into its place, so the list is keyed by these, never by position. They live beside the draft and never reach what is saved.
 * The invariant (one unique key per action) holds whoever changes the list: add and remove move the key of the very action first, and any other change of
 * the length (a reset or a reload of the draft) is reconciled from the end, with fresh keys only, so a key is never missing or repeated.
 */
let nextActionKey = 0;
const newActionKey = (): number => nextActionKey++;
const actionKeys = ref<number[]>([]);
watch(
  () => form.value.actions.length,
  (length) => {
    const keys = actionKeys.value;
    if (keys.length > length) actionKeys.value = keys.slice(0, length);
    else if (keys.length < length) actionKeys.value = [...keys, ...Array.from({ length: length - keys.length }, newActionKey)];
  },
  { immediate: true, flush: 'sync' },
);

const setAction = (index: number, action: AutomationAction): void => {
  const next = [...form.value.actions];
  next[index] = action;
  form.value.actions = next;
};

/** The step whose detail is open: `when`, `if`, `add` while an action is being chosen, `after`, the id of an action, or `try` for the trial on a ticket, which is no step of the rule. */
const picked = ref<string>(props.step ?? 'when');
const actionIds = computed(() => actionKeys.value.map((key) => `action-${key}`));
const chosen = computed(() => (['when', 'if', 'add', 'after', 'try', ...actionIds.value].includes(picked.value) ? picked.value : 'when'));
/** A phone holds the steps or the detail of one, never both: choosing a step goes to its detail and «Listo» comes back. */
const phone = useMediaQuery('(max-width: 47.99rem)');
const inDetail = ref(false);
const showsSteps = computed(() => !phone.value || !inDetail.value);
const showsDetail = computed(() => !phone.value || inDetail.value);
async function choose(step: string): Promise<void> {
  picked.value = step;
  inDetail.value = true;
  if (!phone.value && step !== 'try') return;
  await nextTick();
  if (!phone.value) {
    detailOf(step)?.querySelector<HTMLElement>('input')?.focus(); // the trial is far from the button that opens it
    return;
  }
  const title = detailOf(step)?.querySelector<HTMLElement>('h2'); // the step that had the focus is not on the screen
  title?.setAttribute('tabindex', '-1');
  title?.focus();
}
async function backToSteps(): Promise<void> {
  inDetail.value = false;
  await nextTick();
  formElement.value?.querySelector<HTMLElement>('[aria-current="step"]')?.focus();
}
const detailOf = (step: string): HTMLElement | undefined => [...(formElement.value?.querySelectorAll<HTMLElement>('[data-step]') ?? [])].find((detail) => detail.dataset.step === step);

// The keys move before the actions, so the reconciliation above finds them already in step.
async function addAction(type: AutomationAction['type']): Promise<void> {
  const key = newActionKey();
  actionKeys.value = [...actionKeys.value, key];
  form.value.actions = [...form.value.actions, startingAction(type, props.lookup)];
  picked.value = `action-${key}`;
  await nextTick();
  // The kind was just chosen: the focus goes to what it still asks for.
  const [kind, value] = detailOf(chosen.value)?.querySelectorAll<HTMLElement>('select, textarea, input') ?? [];
  (value ?? kind)?.focus();
}

/** The action of a detail, past the one before or after it. The detail moves with it, so the focus is given back to what had it. */
async function moveAction(index: number, offset: -1 | 1): Promise<void> {
  const swapped = <T,>(list: readonly T[]): T[] => {
    const copy = [...list];
    [copy[index], copy[index + offset]] = [copy[index + offset]!, copy[index]!];
    return copy;
  };
  actionKeys.value = swapped(actionKeys.value);
  form.value.actions = swapped(form.value.actions);
  await nextTick();
  const detail = detailOf(chosen.value);
  (detail?.querySelector<HTMLElement>(`[data-part="action-move-${offset < 0 ? 'up' : 'down'}"]`) ?? detail?.querySelector<HTMLElement>('[data-part^="action-move"]'))?.focus();
}

async function removeAction(index: number): Promise<void> {
  if (form.value.actions.length <= 1) return;
  actionKeys.value = actionKeys.value.filter((_, i) => i !== index);
  form.value.actions = form.value.actions.filter((_, i) => i !== index);
  picked.value = actionIds.value[Math.min(index, actionIds.value.length - 1)] ?? 'add';
  await backToSteps(); // the button that had the focus is gone
}

/**
 * What the rule still needs is said from the first try to save it, or to try it on a ticket, on, each issue at its field, and goes away as its field is put right. Once nothing is left the form is quiet
 * again until the next try, so a field emptied on the way to another text is not an error.
 */
const attempted = ref<'save' | 'try'>();
/** A rule is tried without its name, which decides nothing. */
const issuesTo = (what: 'save' | 'try') => ruleDraftIssues(form.value).filter(({ place }) => what === 'save' || place !== 'name');
const issues = computed(() => (attempted.value === undefined ? [] : issuesTo(attempted.value)));
watch(issues, (left) => {
  if (left.length === 0) attempted.value = undefined;
});
const issuesAt = (place: RuleDraftPlace): RuleDraftValidationIssue[] => issues.value.filter((found) => found.place === place).map((found) => found.issue);
const errorAt = (place: RuleDraftPlace): string | undefined => {
  const [issue] = issuesAt(place);
  return issue === undefined ? undefined : t(`config.automations.editor.validation.${issue}`);
};
/** The step that asks for what is missing at `place`; the name and the lack of actions are not in the detail of any. */
function stepOf(place: RuleDraftPlace): string | undefined {
  if (place === 'timeAmount' || place === 'timeScope') return 'when';
  if (place.startsWith('condition-')) return 'if';
  return actionIds.value.find((_, index) => place === `action-${index}`);
}
const stepErrors = computed(() => {
  const errors: Record<string, string> = {};
  for (const { place, issue } of issues.value) {
    const step = stepOf(place);
    if (step !== undefined) errors[step] ??= t(`config.automations.editor.validation.${issue}`);
  }
  return errors;
});
const formElement = useTemplateRef<HTMLFormElement>('formElement');
/** Opens the step of the first thing to put right and gives its control the focus; `data-invalid` marks a part whose error belongs to no single control. */
async function showFirstIssue(): Promise<void> {
  const place = issues.value[0]?.place;
  const step = place === undefined ? undefined : stepOf(place);
  if (step !== undefined) picked.value = step;
  inDetail.value = step !== undefined;
  await nextTick();
  const area = step === undefined ? formElement.value : detailOf(step);
  area?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] input, [data-invalid] button')?.focus();
}

/** What the administrator is warned about before saving (ADR-0144 §4); the words stay while the dialog closes. */
const doubt = ref<StatusDoubt>();
const warning = ref(false);
let gone = false;
onBeforeUnmount(() => (gone = true));
async function statusDoubt(): Promise<StatusDoubt | undefined> {
  const { trigger, conditions, actions } = form.value;
  // A status archived since is refused when saving, with its own words: a warning about the flow would only be in the way.
  if (actions.some((action) => action.type === 'SET_STATUS' && props.lookup.status(action.statusId)?.archived !== false)) return undefined;
  return props.actions.checkStatus({ trigger: draftToTrigger(trigger), conditions, actions });
}

/** ADR-0148 §4: the rule as the form has it, on the ticket with that number. Nothing is asked of the API for one that lacks something: its steps say what. */
async function tryOn(ticketNumber: string, escalationTeamId?: string, internalRequestProductId?: string, originState?: TryAutomationRuleRequest['originState']): Promise<AutomationTrialOutcome> {
  if (issuesTo('try').length === 0) return props.actions.tryRule(ticketNumber, said.value, escalationTeamId, internalRequestProductId, originState);
  attempted.value ??= 'try';
  return { ok: false, code: INCOMPLETE_RULE };
}

async function submit(): Promise<void> {
  if (busy.value) return;
  notice.value = undefined;
  if (issuesTo('save').length > 0) {
    attempted.value = 'save';
    await showFirstIssue();
    return;
  }
  busy.value = true;
  const checked = JSON.stringify(form.value);
  let edited: boolean;
  try {
    const found = await statusDoubt();
    if (gone) return; // another product, or the list, took the place of the editor: nothing is saved behind it
    edited = JSON.stringify(form.value) !== checked;
    if (found === undefined && !edited) await save();
    else if (found !== undefined && !edited) {
      doubt.value = found;
      warning.value = true;
    }
  } finally {
    busy.value = false;
  }
  if (edited) await submit(); // edited meanwhile: what is saved is what was validated and checked
}

/** ADR-0144 §4: the warning never blocks. */
async function saveAnyway(): Promise<void> {
  warning.value = false;
  if (busy.value) return;
  busy.value = true;
  try {
    await save();
  } finally {
    busy.value = false;
  }
}

async function save(): Promise<void> {
  const outcome =
    props.editing === undefined
      ? await props.actions.create(form.value)
      : await props.actions.update(props.editing.ruleId, form.value, props.editing.version);
  if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  else {
    saved.value = true;
    emit('done');
  }
}
</script>

<template>
  <form
    ref="formElement"
    class="rule-editor"
    novalidate
    data-part="automation-rule-editor"
    @submit.prevent="submit"
  >
    <div
      v-show="showsSteps"
      class="rule-editor__bar"
    >
      <UiButton
        type="button"
        variant="quiet"
        data-part="automation-cancel"
        @click="emit('cancel')"
      >
        <UiIcon name="arrow-left" />
        {{ t('config.automations.backToAll') }}
      </UiButton>
      <div class="rule-editor__save">
        <span
          role="status"
          class="rule-editor__unsaved"
        ><span
          v-if="dirty"
          data-part="rule-unsaved"
        >{{ t('config.automations.unsaved') }}</span></span>
        <UiButton
          type="button"
          variant="secondary"
          data-part="rule-try"
          :aria-current="chosen === 'try' ? 'step' : undefined"
          @click="choose('try')"
        >
          {{ t('config.automations.trial.open') }}
        </UiButton>
        <UiButton
          type="submit"
          :busy="busy"
        >
          {{ t('common.save') }}
        </UiButton>
      </div>
    </div>
    <UiNotice
      v-if="notice"
      tone="error"
      class="rule-editor__notice"
    >
      {{ notice }}
    </UiNotice>

    <div
      v-show="showsSteps"
      class="rule-editor__name"
    >
      <UiInput
        v-model="form.name"
        :label="t('config.automations.editor.name')"
        :error="errorAt('name')"
        data-part="automation-rule-name"
      />
      <UiCheckbox
        v-if="editing === undefined"
        v-model="form.enabled"
        :label="t('config.automations.editor.enabledOnCreate')"
      />
    </div>
    <p
      v-show="showsSteps"
      class="rule-editor__sentence"
      data-part="rule-sentence"
    >
      {{ sentence }}
    </p>

    <div class="rule-editor__work">
      <AutomationRuleSteps
        v-show="showsSteps"
        :when="steps.when"
        :all="steps.all"
        :any="steps.any"
        :actions="form.actions.map((action, index) => ({ id: actionIds[index] ?? '', text: steps.actions[index] ?? '', customerSees: customerSees([action]) }))"
        :stops="form.stopProcessing"
        :chosen="chosen"
        :errors="stepErrors"
        :actions-error="errorAt('actions')"
        @choose="choose"
      />

      <section
        v-show="showsDetail"
        class="rule-editor__detail"
        data-part="step-detail"
        :aria-label="t('config.automations.steps.detail')"
      >
        <div
          v-show="chosen === 'when'"
          class="rule-editor__step"
          data-step="when"
        >
          <h2>{{ t('config.automations.steps.whenTitle') }}</h2>
          <AutomationRuleTriggerEditor
            v-model="form.trigger"
            :lookup="lookup"
            :amount-error="errorAt('timeAmount')"
            :scope-error="errorAt('timeScope')"
          />
        </div>
        <div
          v-show="chosen === 'if'"
          class="rule-editor__step"
          data-step="if"
        >
          <h2>{{ t('config.automations.steps.ifTitle') }}</h2>
          <AutomationRuleConditionsEditor
            v-model="form.conditions"
            :lookup="lookup"
            :aliases="aliases"
            :aliases-failed="aliasesStatus === 'error'"
            :custom-fields="customFields"
            :me-id="meId"
            :measure-first-response="measureFirstResponse"
            :invalid="issues.map((found) => found.place)"
            :products="requestProducts"
            :trigger-event="form.trigger.kind === 'EVENT' ? form.trigger.event : undefined"
          />
        </div>
        <div
          v-for="(action, index) in form.actions"
          v-show="chosen === actionIds[index]"
          :key="actionKeys[index]"
          class="rule-editor__step"
          :data-step="actionIds[index]"
        >
          <AutomationRuleActionEditor
            :model-value="action"
            :index="index"
            :lookup="lookup"
            :product-id="productId"
            :product-name="productName"
            :removable="form.actions.length > 1"
            :movable="{ up: index > 0, down: index < form.actions.length - 1 }"
            :trigger-event="form.trigger.kind === 'EVENT' ? form.trigger.event : undefined"
            :custom-fields="customFields"
            :me-id="meId"
            :issues="issuesAt(`action-${index}`)"
            @update:model-value="(value) => setAction(index, value)"
            @move="(offset) => moveAction(index, offset)"
            @remove="removeAction(index)"
          />
        </div>
        <div
          v-show="chosen === 'add'"
          class="rule-editor__step"
          data-step="add"
        >
          <h2>{{ t('config.automations.steps.addTitle') }}</h2>
          <AutomationRuleActionPicker
            :trigger-event="form.trigger.kind === 'EVENT' ? form.trigger.event : undefined"
            @pick="addAction"
          />
        </div>
        <div
          v-show="chosen === 'after'"
          class="rule-editor__step"
          data-step="after"
        >
          <h2>{{ t('config.automations.steps.afterTitle') }}</h2>
          <AutomationRuleAfterEditor
            v-model="form.stopProcessing"
            :next="next"
            :by-time="form.trigger.kind === 'TIME'"
          />
        </div>
        <div
          v-show="chosen === 'try'"
          class="rule-editor__step"
          data-step="try"
        >
          <h2>{{ t('config.automations.trial.open') }}</h2>
          <AutomationRuleTrial
            :rule="said"
            :names="names"
            :attempt="tryOn"
          />
        </div>
        <div
          v-if="phone"
          class="rule-editor__done"
        >
          <UiButton
            type="button"
            data-part="step-done"
            @click="backToSteps"
          >
            {{ t('config.automations.steps.done') }}
          </UiButton>
        </div>
      </section>
    </div>
  </form>
  <!-- Outside the form: its own submit must never save the rule twice. -->
  <AutomationStatusWarning
    :open="warning"
    :doubt="doubt"
    :submit-label="t('config.automations.statusWarning.saveAnyway')"
    @proceed="saveAnyway"
    @close="warning = false"
  />
</template>

<style scoped>
.rule-editor {
  container: rule-editor / inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.rule-editor__bar,
.rule-editor__save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.rule-editor__bar {
  justify-content: space-between;
}
.rule-editor__bar > :first-child {
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the page */
}
/* Open, as a chosen step is: an edge of 2 px drawn inside. */
.rule-editor__save [aria-current] {
  box-shadow: inset 0 0 0 1px var(--color-action-text);
}
.rule-editor__unsaved {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.rule-editor__unsaved:empty {
  margin-inline-end: calc(-1 * var(--space-3)); /* it stays to announce its words, with no gap of its own */
}
.rule-editor__name {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-inline-size: 40rem;
}
.rule-editor__sentence {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  overflow-wrap: anywhere;
  text-wrap: pretty;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-md);
}
.rule-editor__work {
  display: grid;
  gap: var(--space-5);
  align-items: start;
}
.rule-editor__detail {
  container: rule-detail / inline-size;
  min-inline-size: 0;
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}
.rule-editor__step {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.rule-editor__step h2 {
  margin: 0;
  font-size: var(--text-lg);
  scroll-margin-block-start: 5rem; /* a title that takes the focus stays below the top bar of a phone */
}
/* In sight at the foot of the screen while the detail scrolls over it. */
.rule-editor__done {
  position: sticky;
  inset-block-end: 0;
  display: grid;
  margin: var(--space-4) calc(-1 * var(--space-4)) calc(-1 * var(--space-4));
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border-block-start: 1px solid var(--color-line);
  border-end-start-radius: var(--radius-card);
  border-end-end-radius: var(--radius-card);
}
@media (max-width: 47.99rem) {
  .rule-editor__detail {
    padding: var(--space-4);
  }
}
@container rule-editor (min-width: 56rem) {
  .rule-editor__work {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  }
}
</style>
