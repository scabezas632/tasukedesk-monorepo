<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue';
import type { AutomationRule } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import type { StatusDoubt } from '../../utils/automation-status-check';
import type { Lookup } from '../../utils/directory';
import { emptyRuleDraft, ruleToDraft } from '../../utils/automation-rule-draft';
import { automationActionCount, describeAutomationTrigger } from '../../utils/automation-rules';
import { problemMessageKey } from '../../utils/problem';
import AutomationRuleEditor from './AutomationRuleEditor.vue';
import AutomationRuleRunHistory from './AutomationRuleRunHistory.vue';
import AutomationStatusWarning from './AutomationStatusWarning.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import ConfigDialog from './ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';

/** The ordered list of a product's automation rules (ADR-0085 §10): edit, reorder, enable and disable. */
const props = defineProps<{
  productId: string;
  lookup: Lookup;
  rules: readonly AutomationRule[];
  actions: AutomationRuleActions;
  /** ADR-0134 §3: the logged-in agent, who goes first in the agent choices of a rule. */
  meId?: string;
}>();
const { t, te } = useI18n();

const busy = ref<string>();
const notice = ref<string>();
const editing = ref<{ kind: 'new' } | { kind: 'edit'; id: string }>();
const historyOf = ref<AutomationRule>();
const edited = (): AutomationRule | undefined => {
  const state = editing.value;
  if (state?.kind !== 'edit') return undefined;
  return props.rules.find((rule) => rule.id === state.id);
};
const list = useTemplateRef<HTMLElement>('list');
const addButton = useTemplateRef<{ $el: HTMLElement }>('addButton');
/** Whether nothing holds the focus: what had it is gone or disabled. Anywhere else, the user moved on and keeps their place. */
const focusIsLost = (): boolean => document.activeElement === null || document.activeElement === document.body;
/** After what held the focus went away: the menu button of the row at `index`, or «Nueva regla» when there is no such row. */
function focusRow(index: number): void {
  if (!focusIsLost()) return;
  const menu = list.value?.children.item(index)?.querySelector<HTMLElement>('[data-part="automation-menu"]');
  (menu ?? addButton.value?.$el)?.focus();
}
/** The editor replaced the list, so the button that opened it is gone: the focus goes to its new one. */
async function closeEditor(): Promise<void> {
  const closed = editing.value;
  editing.value = undefined;
  await nextTick();
  focusRow(closed?.kind === 'edit' ? props.rules.findIndex((rule) => rule.id === closed.id) : -1);
}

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

/**
 * The control is disabled while the order is saved, which drops the focus: it goes back there, or to the other arrow of the row when this one reached the end of the list. A user who moved on meanwhile
 * (`movedTo`) keeps their place, also when the new order moved that row, which drops the focus too; when that place can no longer take the focus, the control is what is left.
 */
function keepFocus(control: HTMLElement, movedTo: EventTarget | null): void {
  const active = document.activeElement;
  if (active !== control && active !== movedTo && !focusIsLost()) return;
  if (movedTo instanceof HTMLElement && movedTo.isConnected && !movedTo.matches(':disabled')) {
    movedTo.focus();
    return;
  }
  const target = control.matches(':disabled') ? control.parentElement?.querySelector<HTMLElement>('button:not(:disabled)') : control;
  target?.focus();
}

async function move(rule: AutomationRule, offset: -1 | 1, event: MouseEvent): Promise<void> {
  if (busy.value !== undefined) return;
  const control = event.currentTarget;
  const index = props.rules.findIndex((item) => item.id === rule.id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= props.rules.length) return;
  notice.value = undefined;
  busy.value = rule.id;
  let movedTo: EventTarget | null = null;
  // A press on a disabled control (this arrow, pressed again) moves nobody on, yet the browser hands the focus to the page around it: that is dropped, so the focus counts as lost.
  let pressedDisabled = false;
  // A mouse press elsewhere moves on too: on blank space no focus event follows, and the body is where the focus stays; on a control its focus event follows and wins. Nobody moves on with a touch that may start a
  // scroll, or with a press on a scrollbar: the target is <html> (the window's, also an overlay one) or a scroller, with the press in the band between its client box and its border.
  const scrolls = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll';
  const onScrollbar = (press: PointerEvent): boolean => {
    const { target } = press;
    if (!(target instanceof Element)) return false;
    if (target === document.documentElement) return true;
    const style = getComputedStyle(target);
    const box = target.getBoundingClientRect();
    const [x, y] = [press.clientX - box.left, press.clientY - box.top];
    return (
      (scrolls(style.overflowY) && x >= target.clientLeft + target.clientWidth && x < box.width - parseFloat(style.borderRightWidth)) ||
      (scrolls(style.overflowX) && y >= target.clientTop + target.clientHeight && y < box.height - parseFloat(style.borderBottomWidth))
    );
  };
  const notePress = (press: PointerEvent): void => {
    pressedDisabled = press.target instanceof Element && press.target.closest(':disabled') !== null;
    if (!pressedDisabled && press.pointerType === 'mouse' && !onScrollbar(press)) movedTo = document.body;
  };
  const noteKey = (): void => {
    pressedDisabled = false;
  };
  const noteFocus = (focus: FocusEvent): void => {
    if (!pressedDisabled) movedTo = focus.target;
    else if (focus.target instanceof HTMLElement) focus.target.blur();
  };
  document.addEventListener('pointerdown', notePress);
  document.addEventListener('keydown', noteKey);
  document.addEventListener('focusin', noteFocus);
  try {
    const ids = props.rules.map((item) => item.id);
    const next = [...ids];
    const current = next[index];
    const other = next[target];
    if (current === undefined || other === undefined) return;
    const swapped: [string, string] = [other, current];
    next[index] = swapped[0];
    next[target] = swapped[1];
    const outcome = await props.actions.reorder(next);
    if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    document.removeEventListener('pointerdown', notePress);
    document.removeEventListener('keydown', noteKey);
    document.removeEventListener('focusin', noteFocus);
    busy.value = undefined;
    await nextTick();
    if (control instanceof HTMLElement) keepFocus(control, movedTo);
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
  const index = props.rules.findIndex((item) => item.id === rule.id);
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
    class="automations"
    data-part="automation-rule-list"
  >
    <ConfigPageAction v-if="editing === undefined">
      <UiButton
        ref="addButton"
        data-part="automation-add"
        @click="editing = { kind: 'new' }"
      >
        {{ t('config.automations.add') }}
      </UiButton>
    </ConfigPageAction>

    <AutomationRuleEditor
      v-if="editing?.kind === 'new'"
      :draft="emptyRuleDraft()"
      :product-id="productId"
      :lookup="lookup"
      :actions="actions"
      :me-id="meId"
      @done="closeEditor"
      @cancel="closeEditor"
    />
    <AutomationRuleEditor
      v-else-if="editing?.kind === 'edit' && edited()"
      :draft="ruleToDraft(edited()!)"
      :product-id="productId"
      :lookup="lookup"
      :editing="{ ruleId: edited()!.id, version: edited()!.version }"
      :actions="actions"
      :me-id="meId"
      @done="closeEditor"
      @cancel="closeEditor"
    />

    <template v-else>
      <UiState
        v-if="rules.length === 0"
        kind="empty"
        :title="t('config.automations.empty.title')"
        :description="t('config.automations.empty.text')"
      />
      <ul
        v-else
        ref="list"
        class="cfg-card automations__list"
      >
        <li
          v-for="(rule, index) in rules"
          :key="rule.id"
          class="automations__row"
          data-part="automation-rule"
        >
          <div class="automations__order">
            <UiButton
              variant="quiet"
              :disabled="index === 0 || busy !== undefined"
              data-part="automation-move-up"
              :aria-label="t('config.automations.moveUp')"
              @click="move(rule, -1, $event)"
            >
              ↑
            </UiButton>
            <UiButton
              variant="quiet"
              :disabled="index === rules.length - 1 || busy !== undefined"
              data-part="automation-move-down"
              :aria-label="t('config.automations.moveDown')"
              @click="move(rule, 1, $event)"
            >
              ↓
            </UiButton>
          </div>
          <div class="automations__main">
            <p class="automations__name">
              {{ rule.name }}
            </p>
            <p class="automations__meta">
              <span>{{ describeAutomationTrigger(rule.trigger, (key, params) => t(key, params ?? {})) }}</span>
              <span aria-hidden="true"> · </span>
              <span>{{ t('config.automations.actionCount', { count: automationActionCount(rule) }, automationActionCount(rule)) }}</span>
              <template v-if="rule.stopProcessing">
                <span aria-hidden="true"> · </span>
                <span>{{ t('config.automations.stopProcessing') }}</span>
              </template>
            </p>
            <!-- ADR-0115 §2: deleting a topic can leave a rule without actions, paused; turned on, it would do nothing. -->
            <UiNotice
              v-if="automationActionCount(rule) === 0"
              tone="warning"
              compact
              data-part="automation-no-actions"
            >
              {{ t('config.automations.noActions') }}
            </UiNotice>
          </div>
          <span
            class="automations__state"
            :class="rule.enabled ? 'automations__state--on' : 'automations__state--off'"
            data-part="automation-state"
            :data-enabled="rule.enabled ? 'true' : 'false'"
          >
            <span
              class="automations__state-mark"
              data-part="automation-state-mark"
              :data-mark="rule.enabled ? 'dot' : 'ring'"
              aria-hidden="true"
            />
            {{ rule.enabled ? t('config.automations.enabled') : t('config.automations.disabled') }}
          </span>
          <UiButton
            class="automations__toggle"
            variant="secondary"
            :data-part="rule.enabled ? 'automation-disable' : 'automation-enable'"
            :busy="busy === rule.id"
            @click="toggle(rule)"
          >
            {{ rule.enabled ? t('config.automations.turnOff') : t('config.automations.turnOn') }}
          </UiButton>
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
                  variant="quiet"
                  role="menuitem"
                  data-part="automation-runs"
                  @click="choose(() => (historyOf = rule))"
                >
                  {{ t('config.automations.runs.open') }}
                </UiButton>
                <UiButton
                  variant="quiet"
                  role="menuitem"
                  data-part="automation-edit"
                  @click="choose(() => (editing = { kind: 'edit', id: rule.id }))"
                >
                  {{ t('config.automations.edit') }}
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
      </ul>
      <UiNotice
        v-if="notice"
        tone="error"
        class="automations__notice"
        role="status"
      >
        {{ notice }}
      </UiNotice>
    </template>

    <UiDialog
      :open="historyOf !== undefined"
      :title="t('config.automations.runs.title', { name: historyOf?.name ?? '' })"
      @close="historyOf = undefined"
    >
      <AutomationRuleRunHistory
        v-if="historyOf !== undefined"
        :product-id="productId"
        :rule="historyOf"
      />
    </UiDialog>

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
/* One raised sheet (`.cfg-card`) whose rows stay flat, split by a line. The columns are shared, so the tags and the buttons line up from one rule to the next. */
.automations__list {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.automations__row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  min-height: 4rem;
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--color-line);
}
.automations__row:first-child {
  border-top: 0;
}
.automations__order {
  display: flex;
}
.automations__order .btn {
  min-inline-size: var(--tap);
  padding-inline: 0;
}
.automations__main {
  min-width: 0;
  overflow-wrap: anywhere;
}
.automations__name {
  margin: 0;
  font-weight: 600;
}
.automations__meta {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
/* The state in a word and a mark (DESIGN.md, the Word-And-Mark State Rule), with the colours of the state tag. */
.automations__state {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: var(--space-1);
  min-height: 1.5rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid;
  border-radius: var(--radius-sm);
}
.automations__state-mark {
  width: 0.5rem;
  height: 0.5rem;
  border: 2px solid;
  border-radius: 50%;
}
.automations__state--on {
  color: var(--color-state-on-ink);
  background: var(--color-state-on-bg);
  border-color: var(--color-state-on-line);
}
.automations__state--on .automations__state-mark {
  color: var(--color-state-on-mark);
  background: var(--color-state-on-mark);
}
.automations__state--off {
  color: var(--color-state-off-ink);
  background: var(--color-state-off-bg);
  border-color: var(--color-state-off-line);
}
.automations__state--off .automations__state-mark {
  color: var(--color-state-off-mark);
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
.automations__notice {
  margin-top: var(--space-4);
}
/* A phone: the title and its state on one line and, after a forced break, the controls on the next, with the toggle and the menu at the end. The focus still walks them from the start of the line. */
@media (max-width: 47.99rem) {
  .automations__list {
    display: block;
  }
  .automations__row {
    display: flex;
    flex-wrap: wrap;
    row-gap: 0;
  }
  .automations__row::after {
    content: '';
    order: 2;
    flex-basis: 100%;
    height: var(--space-2);
  }
  .automations__main {
    order: 0;
    flex: 1 1 0;
  }
  .automations__state {
    order: 1;
    align-self: flex-start;
  }
  .automations__order {
    order: 3;
  }
  .automations__toggle {
    order: 4;
    margin-inline-start: auto;
  }
  .automations__menu {
    order: 5;
  }
}
</style>
