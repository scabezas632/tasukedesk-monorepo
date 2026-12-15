<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onBeforeUpdate, onUpdated, ref, useId, useTemplateRef, watch } from 'vue';
import type { AutomationRule, AutomationRuleListItem } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import { useNow } from '../../composables/useNow';
import { useInternalRequestProducts } from '../../utils/internal-request-products';
import { useProductAliases } from '../../composables/useProductAliases';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import type { StatusDoubt } from '../../utils/automation-status-check';
import type { Lookup } from '../../utils/directory';
import { historyOfRule, isNewRule, NEW_RULE, ruleOfHistory, startOfRule, withRule } from '../../utils/automation-address';
import { ruleStart } from '../../utils/automation-rule-start';
import { ruleDraftValidationIssue, ruleToDraft } from '../../utils/automation-rule-draft';
import { sayLastRan } from '../../utils/automation-rule-runs';
import { customerSees, sayAutomationRuleInGroup } from '../../utils/automation-rule-sentence';
import type { RuleNames, RuleWords } from '../../utils/automation-rule-sentence';
import { copiedRuleName, groupAutomationRules, rulesLeftOut, withRulesSwapped } from '../../utils/automation-rules';
import type { AutomationRuleGroup } from '../../utils/automation-rules';
import type { SuggestedRule } from '../../utils/missing-fields-suggestion';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import AutomationRuleEditor from './AutomationRuleEditor.vue';
import AutomationRuleStart from './AutomationRuleStart.vue';
import AutomationRuleRunHistory from './AutomationRuleRunHistory.vue';
import AutomationStatusWarning from './AutomationStatusWarning.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import ConfigDialog from './ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * A product's automation rules, grouped by what triggers them and in order within each group (ADR-0085 §10): edit, reorder, enable and disable. With `opening` it starts on
 * the editor, with a rule another page suggested (ADR-0145 §4): a draft nobody saved, said so above it, and dropped once the editor closes.
 */
const props = defineProps<{
  productId: string;
  /** For the example of a notice to the customer. */
  productName?: string;
  lookup: Lookup;
  rules: readonly AutomationRuleListItem[];
  actions: AutomationRuleActions;
  /** ADR-0134 §3: the logged-in agent, who goes first in the agent choices of a rule. */
  meId?: string;
  /** ADR-0145 §4: what «Formulario» suggested for the open rule, not saved yet; the page drops it once that rule is closed. */
  opening?: SuggestedRule;
}>();
/** What is open over the list: the id of a rule, its history, a new one, or nothing. The page keeps it in the address. */
const opened = defineModel<string>('opened');
/** `update:dirty`: whether the open rule holds changes that were not saved. */
const emit = defineEmits<{ 'update:dirty': [dirty: boolean] }>();
const { t, te, locale } = useI18n();

/** What the sentence of each rule names. The aliases and the form fields are read only for a list whose rules test one. */
const productNaming = (field: 'ALIAS' | 'CUSTOM_FIELD') =>
  computed(() => (props.rules.some(({ conditions }) => [...conditions.all, ...conditions.any].some((condition) => condition.field === field)) ? props.productId : undefined));
const { aliases, status: aliasesStatus } = useProductAliases(productNaming('ALIAS'));
const fieldCatalog = useTicketFieldCatalog(productNaming('CUSTOM_FIELD'));
// ADR-0151: the products a rule on an internal request names, read only for a list whose rules test one.
const requestProducts = useInternalRequestProducts(
  computed(() => props.productId),
  computed(() => props.rules.some(({ conditions }) => [...conditions.all, ...conditions.any].some((condition) => condition.field === 'INTERNAL_REQUEST_PRODUCT'))),
);
const names = computed((): RuleNames => ({ lookup: props.lookup, aliases: aliasesStatus.value === 'ready' ? aliases.value : undefined, customFields: fieldCatalog.value?.fields, products: requestProducts.value }));
const words = computed((): RuleWords => ({ t: (key, params) => t(key, params ?? {}), locale: locale.value }));

const groups = computed(() => groupAutomationRules(props.rules));
/** The rules as they are read on the screen, group by group. */
const shown = computed(() => groups.value.flatMap((group) => group.rules));
const id = useId();
const groupTitle = ({ trigger }: AutomationRuleGroup): string => t(trigger === 'TIME' ? 'config.automations.groupTime' : `config.automations.trigger.event.${trigger}`);
/** What a rule that stops means for the ones below it, by name; nothing when it leaves none out. */
function stopsBefore(group: AutomationRuleGroup, rule: AutomationRule): string | undefined {
  const left = rulesLeftOut(group.rules, rule.id).map(({ name }) => t('config.automations.stops.rule', { name }));
  const last = left.pop();
  if (last === undefined) return undefined;
  const all = left.length === 0 ? last : t('config.automations.stops.several', { rules: left.join(', '), last });
  return t(`config.automations.stops.${group.trigger === 'TIME' ? 'time' : 'event'}`, { rules: all });
}

const busy = ref<string>();
const notice = ref<string>();
const edited = computed(() => props.rules.find((rule) => rule.id === opened.value));
/** The rule whose history is open. */
const past = computed(() => props.rules.find((rule) => rule.id === ruleOfHistory(opened.value)));
const listed = computed(() => !isNewRule(opened.value) && edited.value === undefined && past.value === undefined);
const suggested = computed(() => (!listed.value && props.opening !== undefined && (props.opening.ruleId ?? NEW_RULE) === opened.value ? props.opening : undefined));
/** The clock the last time of each rule is said by: «hoy», «ayer». */
const now = useNow(60_000);
/** What the new rule starts from: the one that was suggested, or the start once it is chosen. */
const start = computed(() => (isNewRule(opened.value) ? (suggested.value ?? ruleStart(startOfRule(opened.value) ?? '', words.value.t)) : undefined));
const panel = useTemplateRef<HTMLElement>('panel');
const list = useTemplateRef<HTMLElement>('list');
const addButton = useTemplateRef<{ $el: HTMLElement }>('addButton');
/** Whether nothing holds the focus: what had it is gone or disabled. Anywhere else, the user moved on and keeps their place. */
const focusIsLost = (): boolean => document.activeElement === null || document.activeElement === document.body;
const menuOf = (index: number): HTMLElement | undefined => [...(list.value?.querySelectorAll<HTMLElement>('[data-part="automation-menu"]') ?? [])][index];
const indexOf = (ruleId: string | undefined): number => shown.value.findIndex((item) => item.id === ruleId);
/** After what held the focus went away: the menu button of the row at `index`, or «Nueva regla» when there is no such row. */
function focusRow(index: number): void {
  if (focusIsLost()) (menuOf(index) ?? addButton.value?.$el)?.focus();
}
const closeEditor = (): void => {
  opened.value = undefined;
};
/** What is open takes the place of what opened it, so the focus goes to the way back; once it closes, also by going back, to the button it came from. */
watch(opened, async (now, closed) => {
  await nextTick();
  if (now === undefined) focusRow(indexOf(ruleOfHistory(closed) ?? closed));
  else if (focusIsLost()) panel.value?.querySelector<HTMLElement>('[data-part="automation-cancel"]')?.focus();
});
/** A browser drops the focus of what moves in the document, as the row of a rule does with a new order: what had it takes it again. */
let held: Element | null = null;
onBeforeUpdate(() => (held = document.activeElement));
onUpdated(() => {
  if (focusIsLost() && held instanceof HTMLElement && held.isConnected) held.focus();
});

/** ADR-0144 §4: the rule about to be turned on whose status action is in doubt; it stays while the dialog closes, so its words do too. */
const doubtful = ref<{ rule: AutomationRule; doubt: StatusDoubt }>();
const warning = ref(false);
let gone = false;
onBeforeUnmount(() => (gone = true));
async function turnOnAnyway(): Promise<void> {
  warning.value = false;
  if (doubtful.value !== undefined) await toggle(doubtful.value.rule, true);
}

/** `sure`: the administrator was warned and goes on. Turning a rule off never asks. */
async function toggle(rule: AutomationRule, sure = false): Promise<void> {
  if (busy.value !== undefined) return;
  notice.value = undefined;
  busy.value = rule.id;
  try {
    const doubt = rule.enabled || sure ? undefined : await props.actions.checkStatus(rule);
    if (gone) return; // another product took the place of the list
    if (doubt !== undefined) {
      doubtful.value = { rule, doubt };
      warning.value = true;
      return;
    }
    const outcome = await (rule.enabled ? props.actions.disable(rule.id) : props.actions.enable(rule.id));
    if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    busy.value = undefined;
  }
}

/** What a screen reader hears of a rule that changed places, as the rest of the list says it only to the eye. */
const moved = ref('');
/** Moves the rule past the one before or after it in its group. */
async function move(group: AutomationRuleGroup, rule: AutomationRule, offset: -1 | 1): Promise<void> {
  const position = group.rules.indexOf(rule) + offset;
  const other = group.rules[position];
  if (busy.value !== undefined || other === undefined) return;
  notice.value = undefined;
  moved.value = '';
  busy.value = rule.id;
  try {
    const outcome = await props.actions.reorder(withRulesSwapped(props.rules, rule.id, other.id));
    if (outcome.ok) moved.value = t('config.automations.moved', { name: rule.name, position: position + 1, count: group.rules.length });
    else notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    busy.value = undefined;
  }
}

/** A copy of the rule, turned off, at the end of its group, as the API puts a new one last. The focus goes on to the copy, unless the user moved on meanwhile. */
async function duplicate(rule: AutomationRule): Promise<void> {
  if (busy.value !== undefined) return;
  notice.value = undefined;
  const draft = { ...ruleToDraft(rule), name: copiedRuleName(rule.name, (name) => t('config.automations.copyName', { name })), enabled: false };
  // A rule can be one that could not be saved today: without actions since its topic was deleted, or on a status category no longer offered.
  const issue = ruleDraftValidationIssue(draft);
  if (issue !== undefined) {
    notice.value = t(`config.automations.editor.validation.${issue}`);
    return;
  }
  busy.value = rule.id;
  try {
    const outcome = await props.actions.create(draft);
    if (!outcome.ok) {
      notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
      return;
    }
    pushToast({ kind: 'success', message: t('config.automations.duplicated', { name: draft.name }) });
    await nextTick();
    if (focusIsLost() || document.activeElement === menuOf(indexOf(rule.id))) menuOf(indexOf(outcome.id))?.focus();
  } finally {
    busy.value = undefined;
  }
}

const pendingDelete = ref<AutomationRule>();
const deleteError = ref<string>();
function askDelete(rule: AutomationRule): void {
  notice.value = undefined;
  deleteError.value = undefined;
  pendingDelete.value = rule;
}
async function confirmDelete(): Promise<void> {
  const rule = pendingDelete.value;
  if (rule === undefined || busy.value !== undefined) return;
  busy.value = rule.id;
  deleteError.value = undefined;
  const index = indexOf(rule.id);
  try {
    const outcome = await props.actions.remove(rule.id);
    // ConfigDialog maps :error through problemMessageKey (same as SlaPolicies).
    if (!outcome.ok) deleteError.value = outcome.code ?? 'UNKNOWN';
    else {
      pendingDelete.value = undefined;
      await nextTick();
      focusRow(index); // the next row took the place of the one deleted
    }
  } finally {
    busy.value = undefined;
  }
}
</script>

<template>
  <section
    ref="panel"
    class="automations"
    data-part="automation-rule-list"
  >
    <ConfigPageAction v-if="listed">
      <UiButton
        ref="addButton"
        data-part="automation-add"
        @click="opened = NEW_RULE"
      >
        {{ t('config.automations.add') }}
      </UiButton>
    </ConfigPageAction>

    <UiNotice
      v-if="suggested"
      tone="info"
      class="automations__suggested"
      data-part="automation-suggested"
    >
      {{ t(`config.automations.suggested.${suggested.kind}`) }}
    </UiNotice>

    <AutomationRuleStart
      v-if="isNewRule(opened) && start === undefined"
      @cancel="closeEditor"
    />
    <AutomationRuleEditor
      v-else-if="start"
      :key="opened"
      :draft="start.draft"
      :step="start.step"
      :product-id="productId"
      :product-name="productName"
      :lookup="lookup"
      :actions="actions"
      :rules="rules"
      :me-id="meId"
      @update:dirty="(dirty) => emit('update:dirty', dirty)"
      @done="closeEditor"
      @cancel="closeEditor"
    />
    <AutomationRuleEditor
      v-else-if="edited"
      :key="edited.id"
      :draft="suggested?.draft ?? ruleToDraft(edited)"
      :step="suggested?.step"
      :product-id="productId"
      :product-name="productName"
      :lookup="lookup"
      :editing="{ ruleId: edited.id, version: edited.version }"
      :actions="actions"
      :rules="rules"
      :me-id="meId"
      @update:dirty="(dirty) => emit('update:dirty', dirty)"
      @done="closeEditor"
      @cancel="closeEditor"
    />
    <AutomationRuleRunHistory
      v-else-if="past"
      :key="past.id"
      :product-id="productId"
      :rule="past"
      :names="names"
      @close="closeEditor"
    />

    <template v-else>
      <UiNotice
        v-if="opened !== undefined"
        tone="warning"
        class="automations__missing"
        data-part="automation-missing"
      >
        {{ t('config.automations.missing') }}
      </UiNotice>
      <UiState
        v-if="rules.length === 0"
        kind="empty"
        :title="t('config.automations.empty.title')"
        :description="t('config.automations.empty.text')"
      />
      <div
        v-else
        ref="list"
        class="automations__groups"
      >
        <section
          v-for="group in groups"
          :key="group.trigger"
          class="automations__group"
          data-part="automation-group"
          :aria-labelledby="`${id}-${group.trigger}`"
        >
          <div class="automations__head">
            <h2
              :id="`${id}-${group.trigger}`"
              class="automations__title"
            >
              {{ groupTitle(group) }}
            </h2>
            <span
              v-if="group.trigger === 'TIME'"
              class="automations__note"
              data-part="automation-group-note"
            >{{ t('config.automations.groupTimeNote') }}</span>
          </div>
          <ol class="cfg-card automations__list">
            <li
              v-for="(rule, index) in group.rules"
              :key="rule.id"
              class="automations__row"
              data-part="automation-rule"
            >
              <span class="automations__position">
                <span
                  v-if="group.rules.length > 1"
                  data-part="automation-position"
                >{{ index + 1 }}</span>
              </span>
              <div class="automations__main">
                <p class="automations__name">
                  <NuxtLink
                    class="automations__link"
                    data-part="automation-name"
                    :to="{ query: withRule({}, rule.id) }"
                  >{{ rule.name }}</NuxtLink>
                </p>
                <p
                  class="automations__meta"
                  data-part="automation-sentence"
                >
                  {{ sayAutomationRuleInGroup(rule, names, words) }}
                  <strong
                    v-if="customerSees(rule.actions)"
                    class="automations__seen"
                  >{{ t('config.automations.sentence.customerSees') }}</strong>
                </p>
                <UiNotice
                  v-if="stopsBefore(group, rule) !== undefined"
                  tone="fact"
                  silent
                  data-part="automation-stops"
                >
                  <strong class="automations__seen">{{ t('config.automations.stops.title') }}</strong> {{ stopsBefore(group, rule) }}
                </UiNotice>
                <!-- ADR-0115 §2: deleting a topic can leave a rule without actions, paused; turned on, it would do nothing. -->
                <UiNotice
                  v-if="rule.actions.length === 0"
                  tone="warning"
                  compact
                  data-part="automation-no-actions"
                >
                  {{ t('config.automations.noActions') }}
                </UiNotice>
              </div>
              <span
                class="automations__last"
                data-part="automation-last"
              >{{ sayLastRan(rule, now, words) }}</span>
              <UiSwitch
                class="automations__switch"
                data-part="automation-switch"
                :label="rule.name"
                :state="rule.enabled ? t('config.automations.enabled') : t('config.automations.disabled')"
                :model-value="rule.enabled"
                :busy="busy === rule.id"
                @update:model-value="toggle(rule)"
              />
              <UiMenu
                class="automations__menu"
                variant="icon"
                part="automation-menu"
                haspopup="menu"
                panel-role="menu"
                panel-class="automations__menu-panel"
                layer
                focus-on-open
                :label="t('config.moreActionsOf', { name: rule.name })"
              >
                <template #trigger>
                  <span
                    class="automations__dots"
                    aria-hidden="true"
                  >⋯</span>
                </template>
                <template #default="{ choose }">
                  <div class="menu__items">
                    <UiButton
                      v-if="index > 0"
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-move-up"
                      @click="choose(() => move(group, rule, -1))"
                    >
                      {{ t('config.automations.moveUp') }}
                    </UiButton>
                    <UiButton
                      v-if="index < group.rules.length - 1"
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-move-down"
                      @click="choose(() => move(group, rule, 1))"
                    >
                      {{ t('config.automations.moveDown') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-runs"
                      @click="choose(() => (opened = historyOfRule(rule.id)))"
                    >
                      {{ t('config.automations.runs.open') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-edit"
                      @click="choose(() => (opened = rule.id))"
                    >
                      {{ t('config.automations.edit') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-duplicate"
                      @click="choose(() => duplicate(rule))"
                    >
                      {{ t('config.automations.duplicate') }}
                    </UiButton>
                    <div
                      class="automations__menu-rule"
                      role="separator"
                    />
                    <UiButton
                      variant="quiet"
                      role="menuitem"
                      data-part="automation-delete"
                      @click="choose(() => askDelete(rule))"
                    >
                      {{ t('config.automations.delete') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </li>
          </ol>
        </section>
      </div>
      <p
        class="sr-only"
        aria-live="polite"
        data-part="automation-moved"
      >
        {{ moved }}
      </p>
      <UiNotice
        v-if="notice"
        tone="error"
        class="automations__notice"
        role="status"
      >
        {{ notice }}
      </UiNotice>
    </template>

    <ConfigDialog
      :open="pendingDelete !== undefined"
      :title="t('config.automations.deleteTitle')"
      :submit-label="t('config.automations.delete')"
      :busy="busy !== undefined"
      :error="deleteError"
      @submit="confirmDelete"
      @close="pendingDelete = undefined"
    >
      <div
        v-if="pendingDelete"
        data-part="automation-delete-dialog"
      >
        <p>{{ t('config.automations.deleteText', { name: pendingDelete.name }) }}</p>
      </div>
    </ConfigDialog>

    <AutomationStatusWarning
      :open="warning"
      :doubt="doubtful?.doubt"
      :submit-label="t('config.automations.statusWarning.turnOnAnyway')"
      @proceed="turnOnAnyway"
      @close="warning = false"
    />
  </section>
</template>

<style scoped>
.automations__groups {
  display: grid;
  gap: var(--space-5);
}
.automations__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-3);
  margin-block-end: var(--space-2);
}
.automations__title {
  margin: 0;
  font-size: var(--text-md);
}
.automations__note {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
/* One raised sheet (`.cfg-card`) whose rows stay flat, split by a line. The columns have one width in every group, so the names and the switches line up down the page. */
.automations__list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.automations__row {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr) 9.25rem 7rem auto;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  min-height: 4rem;
  padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
  border-top: 1px solid var(--color-line);
}
.automations__row:first-child {
  border-top: 0;
}
.automations__position {
  color: var(--color-ink-muted);
  font-family: var(--font-title);
  font-weight: 800;
}
.automations__main {
  min-width: 0;
  overflow-wrap: anywhere;
}
.automations__name {
  margin: 0;
  font-weight: 600;
}
/* The target reaches 44 px without making the row taller: what it covers around the name takes no press. */
.automations__link {
  display: inline-block;
  padding-block: 0.75rem;
  margin-block: -0.75rem;
}
.automations__meta {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.automations__seen {
  color: var(--color-ink);
}
.automations__last {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
.automations__dots {
  font-size: var(--text-lg);
  line-height: 1;
}
.automations__menu :deep(.automations__menu-panel) {
  min-inline-size: 14rem;
  max-inline-size: calc(100vw - 2 * var(--space-2));
  padding: var(--space-1);
}
.automations__menu-rule {
  border-top: 1px solid var(--color-line);
}
.automations__suggested {
  margin-bottom: var(--space-4);
}
.automations__notice {
  margin-top: var(--space-4);
}
.automations__missing {
  margin-bottom: var(--space-4);
}
/* A phone: the number and the rule on one line, its switch and its menu on the next. A rule without a number takes the whole width. */
@media (max-width: 47.99rem) {
  .automations__row {
    grid-template-columns: auto minmax(0, 1fr) auto;
    row-gap: 0;
    padding-inline: var(--space-3);
  }
  .automations__position {
    align-self: start;
  }
  .automations__position:empty {
    display: none;
  }
  .automations__main,
  .automations__last {
    grid-column: 2 / -1;
  }
  .automations__position:empty ~ :is(.automations__main, .automations__last) {
    grid-column: 1 / -1;
  }
  .automations__switch {
    grid-column: 1 / 3;
    justify-self: start;
  }
}
</style>
