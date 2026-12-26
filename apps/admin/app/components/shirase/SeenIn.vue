<script setup lang="ts">
import { computed } from 'vue';
import type { ComponentVisibility } from '@tasuke/sdk';
import { seenIn } from '../../utils/service-catalog';
import type { CatalogWidget } from '../../utils/service-catalog';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0173 §3: the widgets that show a group, or a component without one; that none does is a warning, in words, which asks to choose only of who can (`editable`). */
const props = defineProps<{ visibility: ComponentVisibility; widgets: readonly CatalogWidget[]; editable: boolean }>();
const { t } = useI18n();
const seen = computed(() => seenIn(props.visibility, props.widgets));
const names = computed(() => {
  if (seen.value.kind === 'ALL') return t('shirase.components.allWidgets');
  if (seen.value.kind === 'NONE') return '';
  return seen.value.names.map((name) => (name === undefined ? t('shirase.components.unavailable') : t('shirase.components.widget', { name }))).join(', ');
});
</script>

<template>
  <p
    class="seen"
    :class="{ 'seen--none': seen.kind === 'NONE' }"
    data-part="seen-in"
  >
    <UiIcon :name="seen.kind === 'NONE' ? 'triangle-alert' : 'eye'" />
    <span v-if="seen.kind === 'NONE'">{{ t('shirase.components.unseen') }}<template v-if="editable">{{ ` ${t('shirase.components.chooseWhere')}` }}</template></span>
    <span v-else>{{ t('shirase.components.seenIn') }} <strong>{{ names }}</strong></span>
  </p>
</template>

<style scoped>
.seen {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.seen strong {
  color: var(--color-ink);
}

.seen--none {
  font-weight: 600;
  color: var(--color-ink);
}
</style>
