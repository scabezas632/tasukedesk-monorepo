<script setup lang="ts">
import { computed } from 'vue';
import type { ComponentVisibility } from '@tasuke/sdk';
import { seenIn } from '../../utils/service-catalog';
import type { CatalogWidget } from '../../utils/service-catalog';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0173 §3, §8: the widgets that show a group, or a component without one, and the public page that is on: its own, or the general one. That nothing shows it is a warning, in
 * words, which asks to choose only of who can (`editable`).
 */
const props = defineProps<{ visibility: ComponentVisibility; widgets: readonly CatalogWidget[]; page?: 'own' | 'general' | undefined; editable: boolean }>();
const { t } = useI18n();
const seen = computed(() => seenIn(props.visibility, props.widgets));
const names = computed(() => {
  if (seen.value.kind === 'ALL') return t('shirase.components.allWidgets');
  if (seen.value.kind === 'NONE') return undefined;
  return seen.value.names.map((name) => (name === undefined ? t('shirase.components.unavailable') : t('shirase.components.widget', { name }))).join(', ');
});
</script>

<template>
  <p
    class="seen"
    :class="{ 'seen--none': !names && !page }"
    data-part="seen-in"
  >
    <UiIcon :name="names || page ? 'eye' : 'triangle-alert'" />
    <span v-if="!names && !page">{{ t('shirase.components.unseen') }}<template v-if="editable">{{ ` ${t('shirase.components.chooseWhere')}` }}</template></span>
    <span v-else>{{ t('shirase.components.seenIn') }} <strong v-if="names">{{ names }}</strong><template v-if="page"><template v-if="names">{{ ` ${t('shirase.components.and')} ` }}</template><strong><NuxtLink to="/shirase/status-page">{{ t(`shirase.components.page.${page}`) }}</NuxtLink></strong></template></span>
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
