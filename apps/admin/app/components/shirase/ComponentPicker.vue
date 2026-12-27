<script setup lang="ts">
import type { ComponentImpact } from '../../utils/bulletins';
import { computed, useId } from 'vue';
import type { BulletinComponent, ServiceCatalog } from '@tasuke/sdk';
import { catalogEntries, componentLabel, STATE_ICONS } from '../../utils/bulletins';
import type { DraftForm } from '../../utils/bulletins';
import { fewNames } from '../../utils/prepared-draft';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import AddComponent from './AddComponent.vue';
import BroughtBy from './BroughtBy.vue';

/**
 * ADR-0173 §2: the components a bulletin names: those an incident affects, each «Con problemas» or «Caído», or those of a maintenance (`planned`), which says no impact. `named` says
 * the names of the ones the catalog no longer offers (archived). One that an alert brought says by which services (`broughtBy`) and comes without its impact, which only a person knows:
 * `asked` points out the ones that still have none. In the short version of a phone the list is a `card` of its own, and the way to add others may wait elsewhere (`adds`).
 */
const props = withDefaults(
  defineProps<{
    modelValue: DraftForm['components'];
    catalog: ServiceCatalog;
    named?: readonly BulletinComponent[];
    planned?: boolean;
    broughtBy?: (componentId: string) => readonly string[];
    asked?: boolean;
    card?: boolean;
    adds?: boolean;
  }>(),
  { named: undefined, broughtBy: undefined, adds: true },
);
const emit = defineEmits<{ 'update:modelValue': [components: DraftForm['components']] }>();
const { t } = useI18n();
const id = useId();

const entries = computed(() => catalogEntries(props.catalog));
const chosen = computed(() =>
  props.modelValue.map((component) => {
    const entry = entries.value.find((candidate) => candidate.id === component.componentId);
    const kept = props.named?.find((candidate) => candidate.id === component.componentId);
    return { ...component, label: componentLabel(entry ?? kept ?? { name: component.componentId, groupName: null }), archived: entry === undefined, by: fewNames(props.broughtBy?.(component.componentId) ?? []) };
  }),
);
const unknown = computed(() => !props.planned && props.modelValue.some(({ impact }) => impact === null));
const IMPACTS: readonly ComponentImpact[] = ['DEGRADED', 'DOWN'];

const remove = (componentId: string): void => emit('update:modelValue', props.modelValue.filter((component) => component.componentId !== componentId));
const set = (componentId: string, impact: ComponentImpact): void =>
  emit('update:modelValue', props.modelValue.map((component) => (component.componentId === componentId ? { componentId, impact } : component)));
</script>

<template>
  <div class="picker">
    <ul
      v-if="chosen.length > 0"
      class="picker__list"
      :class="{ 'cfg-card picker__list--card': card }"
    >
      <li
        v-for="component in chosen"
        :key="component.componentId"
        class="picker__row"
        data-part="chosen-component"
      >
        <div class="picker__name">
          <span class="cfg-strong">{{ component.label }}</span>
          <span
            v-if="component.archived"
            class="picker__error"
          >{{ t('shirase.bulletins.editor.archived') }}</span>
          <BroughtBy
            v-if="component.by.names.length > 0"
            :services="component.by"
          />
        </div>
        <fieldset
          v-if="!planned"
          class="segment"
          :aria-describedby="component.impact === null ? `${id}-choose` : undefined"
          :data-invalid="asked && component.impact === null ? 'true' : undefined"
        >
          <legend class="sr-only">
            {{ t('shirase.bulletins.editor.impactOf', { name: component.label }) }}
          </legend>
          <label
            v-for="impact in IMPACTS"
            :key="impact"
            class="segment__option"
            :class="[`segment__option--${impact}`, { 'segment__option--on': component.impact === impact }]"
          >
            <input
              class="sr-only"
              type="radio"
              :name="`${id}-${component.componentId}`"
              :value="impact"
              :checked="component.impact === impact"
              @change="set(component.componentId, impact)"
            >
            <UiIcon
              :name="STATE_ICONS[impact]"
              :size="16"
            />
            {{ t(`shirase.bulletins.state.${impact}`) }}
          </label>
        </fieldset>
        <UiButton
          class="picker__remove"
          variant="icon"
          data-part="remove-component"
          :aria-label="t('shirase.bulletins.editor.removeComponent', { name: component.label })"
          @click="remove(component.componentId)"
        >
          <UiIcon name="x" />
        </UiButton>
      </li>
    </ul>
    <AddComponent
      v-if="adds"
      :catalog="catalog"
      :chosen="modelValue"
      @add="$emit('update:modelValue', [...modelValue, $event])"
    />
    <p
      v-if="unknown"
      :id="`${id}-choose`"
      class="picker__choose"
      :class="{ 'picker__error': asked }"
      data-part="choose-impact"
    >
      <UiIcon
        :name="asked ? 'triangle-alert' : 'info'"
        :size="16"
      />{{ t('shirase.bulletins.editor.chooseImpact') }}
    </p>
  </div>
</template>

<style scoped>
.picker {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.picker__list {
  justify-self: stretch;
  margin: 0;
  padding: 0;
  list-style: none;
}

.picker__list:not(.picker__list--card) {
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.picker__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
}

.picker__row + .picker__row {
  border-top: 1px solid var(--color-line);
}

.picker__name {
  display: grid;
  overflow-wrap: anywhere;
}

.picker__choose {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.picker__choose :deep(svg) {
  flex: none;
  margin-top: 0.15em;
}

.picker__error {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
}

.segment {
  display: flex;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-1);
  background: var(--color-surface-sunken);
  border: 0;
  border-radius: var(--radius-md);
}

.segment[data-invalid='true'] {
  outline: 2px solid var(--color-error-line);
}

.segment__option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.segment__option--on {
  font-weight: 700;
  color: var(--color-ink);
  background: var(--color-surface);
  border-color: var(--color-action-text);
}

.segment__option--on.segment__option--DEGRADED :deep(svg) {
  color: var(--color-warning-line);
}

.segment__option--on.segment__option--DOWN :deep(svg) {
  color: var(--color-error-line);
}

.segment__option:has(:focus-visible) {
  outline: var(--focus-ring);
}

@media (max-width: 47.99rem) {
  .picker__row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .picker__remove {
    grid-area: 1 / 2;
  }

  .segment {
    grid-column: 1 / -1;
  }

  .segment__option {
    flex: 1;
  }
}
</style>
