<script setup lang="ts">
import { ref } from 'vue';
import type { AutomationRule } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import type { Lookup } from '../../utils/directory';
import { emptyRuleDraft, ruleToDraft } from '../../utils/automation-rule-draft';
import { automationActionCount, describeAutomationTrigger } from '../../utils/automation-rules';
import { problemMessageKey } from '../../utils/problem';
import AutomationRuleEditor from './AutomationRuleEditor.vue';
import AutomationRuleRunHistory from './AutomationRuleRunHistory.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import ConfigDialog from './ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiState from '../ui/UiState.vue';

/** The ordered list of a product's automation rules (ADR-0085 §10): edit, reorder, enable and disable. */
const props = defineProps<{
  productId: string;
  lookup: Lookup;
  rules: readonly AutomationRule[];
  actions: AutomationRuleActions;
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
const closeEditor = (): void => {
  editing.value = undefined;
};

async function toggle(rule: AutomationRule): Promise<void> {
  if (busy.value !== undefined) return;
  notice.value = undefined;
  busy.value = rule.id;
  try {
    const outcome = await (rule.enabled ? props.actions.disable(rule.id) : props.actions.enable(rule.id));
    if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    busy.value = undefined;
  }
}

async function move(rule: AutomationRule, offset: -1 | 1): Promise<void> {
  if (busy.value !== undefined) return;
  const index = props.rules.findIndex((item) => item.id === rule.id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= props.rules.length) return;
  notice.value = undefined;
  busy.value = rule.id;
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
  try {
    const outcome = await props.actions.remove(rule.id);
    // ConfigDialog maps :error through problemMessageKey (same as SlaPolicies).
    if (!outcome.ok) deleteError.value = outcome.code ?? 'UNKNOWN';
    else pendingDelete.value = undefined;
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
        class="automations__list"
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
              @click="move(rule, -1)"
            >
              ↑
            </UiButton>
            <UiButton
              variant="quiet"
              :disabled="index === rules.length - 1 || busy !== undefined"
              data-part="automation-move-down"
              :aria-label="t('config.automations.moveDown')"
              @click="move(rule, 1)"
            >
              ↓
            </UiButton>
          </div>
          <div class="automations__main">
            <p class="automations__name">
              {{ rule.name }}
            </p>
            <p class="automations__meta">
              <span :data-enabled="rule.enabled ? 'true' : 'false'">{{ rule.enabled ? t('config.automations.enabled') : t('config.automations.disabled') }}</span>
              <span aria-hidden="true"> · </span>
              <span>{{ describeAutomationTrigger(rule.trigger, (key, params) => t(key, params ?? {})) }}</span>
              <span aria-hidden="true"> · </span>
              <span>{{ t('config.automations.actionCount', { count: automationActionCount(rule) }, automationActionCount(rule)) }}</span>
              <span
                v-if="rule.stopProcessing"
                aria-hidden="true"
              >
                · {{ t('config.automations.stopProcessing') }}
              </span>
            </p>
          </div>
          <div class="automations__toolbar">
            <UiButton
              variant="secondary"
              data-part="automation-runs"
              @click="historyOf = rule"
            >
              {{ t('config.automations.runs.open') }}
            </UiButton>
            <UiButton
              variant="secondary"
              data-part="automation-edit"
              @click="editing = { kind: 'edit', id: rule.id }"
            >
              {{ t('config.automations.edit') }}
            </UiButton>
            <UiButton
              variant="secondary"
              data-part="automation-delete"
              @click="askDelete(rule)"
            >
              {{ t('config.automations.delete') }}
            </UiButton>
            <UiButton
              variant="secondary"
              :data-part="rule.enabled ? 'automation-disable' : 'automation-enable'"
              :busy="busy === rule.id"
              @click="toggle(rule)"
            >
              {{ rule.enabled ? t('config.automations.turnOff') : t('config.automations.turnOn') }}
            </UiButton>
          </div>
        </li>
      </ul>
      <p
        v-if="notice"
        class="automations__notice"
        role="status"
      >
        {{ notice }}
      </p>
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
  </section>
</template>

<style scoped>
.automations__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.automations__row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.automations__order {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.automations__main {
  flex: 1;
  min-width: 0;
}
.automations__toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
}
.automations__name {
  margin: 0;
  font-weight: 600;
}
.automations__meta {
  margin: var(--space-1) 0 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
.automations__notice {
  margin: var(--space-4) 0 0;
  color: var(--color-danger);
}
</style>
