<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CustomField, ResolvedCustomField } from '@tasuke/sdk';
import { fieldSentenceOf } from '../../utils/custom-fields';
import { emailAskOf } from '../../utils/missing-fields-suggestion';
import { isAdopted } from '../../utils/organization-fields';
import { isUnifyingField } from '../../utils/organization-field-unification';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import FieldRuleControl from './FieldRuleControl.vue';

/**
 * ADR-0152 §1: one field of the form on one line: a button that opens its details, its name, short chips (the type, «Organización», «Controla N campos» / «Condicional» and
 * «1 aviso»), the rule of the topic in view and «Editar» with the «⋯» menu. The details hold what ADR-0118 §9 asks to say in words: what the customer does with the field, its
 * condition, what it controls, whether the customer of an e-mail is asked for it, the unification, the warning of a subtopic and the key for the code. The sentences that need the
 * catalog (`condition`, `controls`, `warning`) come said by the page, which owns them; the row only shows them. `resolved` is absent on the base form, where the field's default
 * rule is shown and cannot be changed.
 */
const props = defineProps<{
  field: CustomField;
  first: boolean;
  last: boolean;
  expanded: boolean;
  resolved?: ResolvedCustomField;
  topicName: string;
  sourceTopicName?: string;
  ruleBusy: boolean;
  moving: boolean;
  canPromote?: boolean;
  receivesEmail?: boolean;
  condition?: string;
  controls?: string;
  controlsCount: number;
  warning?: string;
}>();
const emit = defineEmits<{ toggle: []; set: [rule: ResolvedCustomField['rule']]; inherit: []; edit: []; move: [direction: 'up' | 'down']; promote: []; archive: [] }>();
const { t } = useI18n();
const detailsId = `field-details-${useId()}`;

const adopted = computed(() => isAdopted(props.field));
const unifying = computed(() => isUnifyingField(props.field));
/** A list of the product's own site, or one the product suggests, says so instead of «Lista de opciones». */
const typeName = computed(() => {
  const field = props.field;
  if (field.source === 'HOST') return t('config.formFields.chips.hostList');
  if (field.fill === 'SUGGESTED' && (field.type === 'SELECT' || field.type === 'MULTI_SELECT')) return t('config.formFields.chips.suggestedList');
  return t(`config.formFields.types.${field.type}.name`);
});
</script>

<template>
  <li
    class="field"
    data-part="field"
    :data-key="field.key"
  >
    <div class="field__line">
      <button
        type="button"
        class="field__toggle"
        data-part="field-toggle"
        :aria-expanded="expanded"
        :aria-controls="detailsId"
        :aria-label="t('config.formFields.toggleDetails', { name: field.label })"
        @click="emit('toggle')"
      >
        <UiIcon
          class="field__chevron"
          :class="{ 'field__chevron--open': expanded }"
          name="chevron-right"
          :size="16"
        />
      </button>
      <div
        class="field__name"
        data-part="field-chips"
      >
        <span
          class="cfg-strong"
          data-part="field-name"
        >{{ field.label }}</span>
        <span
          class="chip"
          data-chip="type"
        >{{ typeName }}</span>
        <span
          v-if="adopted"
          class="chip chip--org"
          data-chip="organization"
          data-part="organization-badge"
        >{{ t('config.formFields.chips.organization') }}</span>
        <span
          v-if="controlsCount > 0"
          class="chip chip--logic"
          data-chip="logic"
        >{{ t('config.formFields.chips.controls', { count: controlsCount }, controlsCount) }}</span>
        <span
          v-if="field.condition !== null"
          class="chip chip--logic"
          data-chip="logic"
        >{{ t('config.formFields.chips.conditional') }}</span>
        <span
          v-if="warning !== undefined"
          class="chip chip--warning"
          data-chip="warning"
        >{{ t('config.formFields.chips.warning') }}</span>
      </div>
      <div class="field__rule">
        <FieldRuleControl
          :field-label="field.label"
          :topic-name="topicName"
          :rule="resolved?.rule ?? field.defaultRule"
          :source="resolved?.ruleSource ?? 'DEFAULT'"
          :source-topic-name="sourceTopicName"
          :busy="ruleBusy || unifying"
          :locked="resolved === undefined"
          @set="(rule) => emit('set', rule)"
          @inherit="emit('inherit')"
        />
      </div>
      <div class="cfg-actions field__actions">
        <UiButton
          variant="quiet"
          data-part="edit"
          :disabled="unifying"
          @click="emit('edit')"
        >
          {{ t('config.formFields.edit') }}
        </UiButton>
        <UiMenu
          :label="t('config.moreActionsOf', { name: field.label })"
          part="row-menu"
          floating
          panel-class="row-menu__panel"
        >
          <template #trigger>
            <span
              class="row-menu__dots"
              aria-hidden="true"
            >⋯</span>
          </template>
          <template #default="{ choose }">
            <div class="menu__items">
              <UiButton
                v-if="!first"
                variant="quiet"
                data-part="move-up"
                :disabled="moving"
                @click="choose(() => emit('move', 'up'))"
              >
                {{ t('config.formFields.moveUp') }}
              </UiButton>
              <UiButton
                v-if="!last"
                variant="quiet"
                data-part="move-down"
                :disabled="moving"
                @click="choose(() => emit('move', 'down'))"
              >
                {{ t('config.formFields.moveDown') }}
              </UiButton>
              <UiButton
                v-if="canPromote && !adopted && !unifying"
                variant="quiet"
                data-part="promote"
                @click="choose(() => emit('promote'))"
              >
                {{ t('config.formFields.organization.promote') }}
              </UiButton>
              <UiButton
                v-if="!unifying"
                variant="quiet"
                :data-part="adopted ? 'stop-using' : 'archive'"
                @click="choose(() => emit('archive'))"
              >
                {{ adopted ? t('config.formFields.organization.stopUsing') : t('config.formFields.archive') }}
              </UiButton>
            </div>
          </template>
        </UiMenu>
      </div>
    </div>
    <div
      v-if="expanded"
      :id="detailsId"
      class="field__details"
      data-part="field-details"
    >
      <p
        v-for="sentence in fieldSentenceOf(field, t)"
        :key="sentence"
        class="field__sentence"
        data-part="field-sentence"
      >
        {{ sentence }}
      </p>
      <p
        v-if="condition"
        class="field__sentence"
        data-part="field-condition"
      >
        {{ condition }}
      </p>
      <p
        v-if="controls"
        class="field__sentence"
        data-part="field-controls"
      >
        {{ controls }}
      </p>
      <p
        v-if="receivesEmail"
        class="field__sentence"
        data-part="field-email"
      >
        {{ t(`config.formFields.email.fields.${emailAskOf(field)}`) }}
      </p>
      <p
        v-if="unifying"
        class="field__sentence cfg-muted"
        data-part="unifying"
      >
        {{ t('config.formFields.unifying') }}
      </p>
      <p
        v-if="warning !== undefined"
        class="field__warning"
        data-part="field-warning"
      >
        {{ warning }}
      </p>
      <p
        class="field__key"
        data-part="field-key"
      >
        {{ t('config.formFields.keyForCode') }}: <code>{{ field.key }}</code>
      </p>
    </div>
  </li>
</template>

<style scoped>
.field + .field {
  border-top: 1px solid var(--color-line);
}

.field__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
}

.field__line:hover {
  background: var(--color-surface-sunken);
}

.field__toggle {
  flex: none;
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.field__toggle:hover {
  background: var(--color-selected);
}

.field__chevron {
  transition: transform 0.15s;
}

.field__chevron--open {
  transform: rotate(90deg);
}

.field__name {
  flex: 1 1 12rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
}

/* The rule and the actions keep a column of their own, so the controls of every row line up under the column header. */
.field__rule {
  flex: none;
  width: var(--field-rule-width, 15.75rem);
}

.field__actions {
  flex: none;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  width: var(--field-actions-width, 9rem);
}

.chip {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: 999px;
}

.chip--org,
.chip--logic {
  font-weight: 500;
  color: var(--color-action-text);
  background: var(--color-selected);
  border-color: transparent;
}

.chip--warning {
  color: var(--color-ink);
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.field__details {
  display: grid;
  gap: var(--space-1);
  padding: 0 var(--space-3) var(--space-3) 3.5rem;
}

.field__details p {
  margin: 0;
}

.field__sentence {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.field__warning {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.field__key {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.field__key code {
  padding: 0 var(--space-1);
  font-family: var(--font-mono);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

/* «⋯» opens the rest of a row's actions in a panel that floats under it, aligned to the end of the row. */
.row-menu__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

.field :deep(.row-menu__panel) {
  inset-inline: auto 0;
  min-width: 14rem;
  padding: var(--space-1);
  text-align: start;
}
</style>
