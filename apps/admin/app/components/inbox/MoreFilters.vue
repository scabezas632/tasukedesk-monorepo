<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import type { FilterField, FilterPlace } from '../../composables/useFilterFields';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * ADR-0159 §1: «Más filtros», the filters with no place of their own on the line, by what they are about. Pressing one closes the menu and asks for it (`pick`), and the line shows it, open. The custom
 * fields of the product are a list of their own behind «Campo personalizado».
 */
const props = defineProps<{ fields: readonly FilterField[] }>();
const emit = defineEmits<{ pick: [id: string] }>();
const { t } = useI18n();

const at = (place: FilterPlace): readonly FilterField[] => props.fields.filter((field) => field.place === place && field.value.kind !== 'fixed');
const customFields = computed(() => at('fields'));
const groups = computed(() =>
  (['ticket', 'company', 'dates'] as const)
    .map((place) => ({
      place,
      items: [...at(place).map((field) => ({ id: field.id, label: field.label })), ...(place === 'ticket' && customFields.value.length > 0 ? [{ id: 'fields', label: t('inbox.filters.field') }] : [])],
    }))
    .filter((group) => group.items.length > 0),
);

const inFields = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const menu = useTemplateRef<{ fit: () => Promise<void> }>('menu');
const focusOn = (selector: string): void => root.value?.querySelector<HTMLElement>(selector)?.focus();

/** The list of the custom fields in the place of the groups, or back; the focus goes to where the way back is, or to what opened it. */
async function turn(toFields: boolean): Promise<void> {
  inFields.value = toFields;
  await nextTick();
  focusOn(toFields ? '[data-part="more-back"]' : '[data-more="fields"]');
  await menu.value?.fit();
}
defineExpose({ focus: (): void => focusOn('[data-part="more-filters"]') });
</script>

<template>
  <div
    ref="root"
    class="more"
  >
    <UiMenu
      ref="menu"
      variant="quiet"
      layer
      align="start"
      focus-on-open
      part="more-filters"
      trigger-class="more__trigger"
      panel-class="more__panel"
      @update:open="inFields = false"
    >
      <template #trigger>
        <UiIcon
          name="plus"
          :size="16"
        />
        {{ t('inbox.filters.more') }}
      </template>
      <template #default="{ choose }">
        <template v-if="inFields">
          <button
            type="button"
            class="more__item more__item--back"
            data-part="more-back"
            @click="turn(false)"
          >
            <UiIcon
              name="chevron-left"
              :size="16"
            />
            {{ t('inbox.filters.field') }}
          </button>
          <div class="more__fields">
            <button
              v-for="field in customFields"
              :key="field.id"
              type="button"
              class="more__item"
              :data-more="field.id"
              @click="choose(() => emit('pick', field.id))"
            >
              {{ field.label }}
            </button>
          </div>
        </template>
        <div
          v-for="group in inFields ? [] : groups"
          :key="group.place"
          role="group"
          :aria-labelledby="`more-${group.place}`"
          data-part="more-group"
        >
          <p
            :id="`more-${group.place}`"
            class="more__heading"
            data-part="more-heading"
          >
            {{ t(`inbox.filters.groups.${group.place}`) }}
          </p>
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            class="more__item"
            :data-more="item.id"
            @click="item.id === 'fields' ? turn(true) : choose(() => emit('pick', item.id))"
          >
            {{ item.label }}
            <UiIcon
              class="more__chevron"
              name="chevron-right"
              :size="16"
            />
          </button>
        </div>
      </template>
    </UiMenu>
  </div>
</template>

<style scoped>
.more :deep(.more__trigger) {
  min-height: var(--control-height);
  padding: 0 var(--space-3) 0 0.625rem;
  font-weight: 500;
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.more :deep(.more__panel) {
  width: 16rem;
  padding: var(--space-2);
}

.more__heading {
  padding: 0.375rem var(--space-2) var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.more__item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font: inherit;
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.more__item:hover {
  background: var(--color-surface-sunken);
}

.more__item--back {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.more__chevron {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.more__fields {
  max-height: 20rem;
  overflow-y: auto;
}
</style>
