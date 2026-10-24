<script setup lang="ts">
import { MAX_SELECTION } from '../../utils/ticket-selection';
import UiButton from '../ui/UiButton.vue';

/**
 * The bar of the tickets marked in the inbox (ADR-0084 §2, §7), presentational: a named region that says how many are selected, the bulk actions (the `actions` slot), «Seleccionar
 * todo» while some loaded ticket is not marked, and «Quitar selección». A selection of several products takes no action: the bar says so in words instead of offering them. A mark
 * the cap of 100 stopped is said too. While a bulk action applies (`locked`) «Seleccionar todo» and «Quitar selección» are disabled. What a bulk action is doing or did goes in the `status` slot, under the line.
 */
withDefaults(defineProps<{ count: number; loaded: number; severalProducts: boolean; capped: boolean; locked?: boolean }>(), { locked: false });
defineEmits<{ 'select-all': []; clear: [] }>();
const { t } = useI18n();
</script>

<template>
  <section
    class="selection-bar"
    data-part="selection-bar"
    :aria-label="t('inbox.selection.label')"
  >
    <div class="selection-bar__line">
      <p
        class="selection-bar__count"
        data-part="selection-count"
      >
        {{ t('inbox.selection.count', { n: count }, count) }}
      </p>
      <div
        v-if="!severalProducts && count > 0"
        class="selection-bar__actions"
      >
        <slot name="actions" />
      </div>
      <div class="selection-bar__tools">
        <UiButton
          v-if="count < loaded"
          variant="quiet"
          data-part="selection-all"
          :disabled="locked"
          @click="$emit('select-all')"
        >
          {{ t('inbox.selection.selectAll') }}
        </UiButton>
        <UiButton
          v-if="count > 0"
          variant="quiet"
          data-part="selection-clear"
          :disabled="locked"
          @click="$emit('clear')"
        >
          {{ t('inbox.selection.clear') }}
        </UiButton>
      </div>
    </div>
    <p
      v-if="severalProducts"
      class="selection-bar__note"
      data-part="selection-products"
    >
      {{ t('inbox.selection.severalProducts') }}
    </p>
    <p
      v-if="capped"
      class="selection-bar__note"
      data-part="selection-capped"
    >
      {{ t('inbox.selection.capped', { max: MAX_SELECTION }) }}
    </p>
    <slot name="status" />
  </section>
</template>

<style scoped>
/* A raised strip above the list that stays in sight while the list scrolls under it (under the rail's strip on a desktop, the top bar on a phone). */
.selection-bar {
  position: sticky;
  top: var(--work-inset);
  z-index: 20;
  display: grid;
  gap: var(--space-2);
  margin: 0 var(--space-3) var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

@media (max-width: 63.99rem) {
  .selection-bar {
    top: 3.5rem; /* the height of the top bar */
  }
}

@media (max-width: 47.99rem) {
  .selection-bar {
    margin-inline: var(--space-2);
  }
}

.selection-bar__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.selection-bar__count {
  font-family: var(--font-title);
  font-weight: 800;
}

.selection-bar__actions,
.selection-bar__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
}

.selection-bar__tools {
  margin-inline-start: auto;
}

.selection-bar__note {
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}
</style>
