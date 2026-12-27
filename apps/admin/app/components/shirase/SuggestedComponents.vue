<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BulletinAlerts, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinOutcome } from '../../composables/useBulletins';
import { catalogEntries, componentLabel, momentWords } from '../../utils/bulletins';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import AlertTag from './AlertTag.vue';
import BroughtBy from './BroughtBy.vue';

/**
 * ADR-0173 §6: what a later alert brings to a bulletin that a person wrote. No machine adds it: a person does, saying its impact, or says that it is not part of it, and no alert of this
 * bulletin suggests it again. Without `ignore`, whoever reads may do neither.
 */
const props = defineProps<{ suggestions: BulletinAlerts['suggestions']; catalog: ServiceCatalog; now: number; ignore?: ((componentId: string) => Promise<BulletinOutcome>) | undefined }>();
defineEmits<{ add: [componentId: string] }>();
const { t, te, locale } = useI18n();

const rows = computed(() => {
  const entries = catalogEntries(props.catalog);
  return props.suggestions.flatMap((suggestion) => {
    const entry = entries.find(({ id }) => id === suggestion.componentId);
    return entry === undefined ? [] : [{ ...suggestion, label: componentLabel(entry) }];
  });
});

const ignoring = ref<string>();
async function askToIgnore(componentId: string): Promise<void> {
  if (props.ignore === undefined || ignoring.value !== undefined) return;
  ignoring.value = componentId;
  const outcome = await props.ignore(componentId);
  ignoring.value = undefined;
  if (!outcome.ok) pushToast({ kind: 'error', message: t(problemMessageKey(outcome.code, (key) => te(key))) });
}
</script>

<template>
  <ul
    v-if="rows.length > 0"
    class="suggested"
    :aria-label="t('shirase.bulletins.suggested.list')"
  >
    <li
      v-for="{ componentId, services, since, label } in rows"
      :key="componentId"
      class="suggested__row"
      data-part="suggested-component"
    >
      <div class="suggested__words">
        <p class="cfg-strong">
          {{ label }}
        </p>
        <p class="cfg-muted suggested__by">
          <BroughtBy :services="services" />{{ `, ${momentWords(since, now, locale)}` }}
        </p>
      </div>
      <AlertTag active>
        {{ t('shirase.bulletins.alerts.activeNow') }}
      </AlertTag>
      <div
        v-if="ignore"
        class="suggested__actions"
      >
        <UiButton
          variant="secondary"
          data-part="add-suggested"
          :aria-label="t('shirase.bulletins.suggested.addOf', { name: label })"
          @click="$emit('add', componentId)"
        >
          {{ t('shirase.bulletins.suggested.add') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="ignore-suggested"
          :aria-label="t('shirase.bulletins.suggested.ignoreOf', { name: label })"
          :busy="ignoring === componentId"
          @click="askToIgnore(componentId)"
        >
          {{ t('shirase.bulletins.suggested.ignore') }}
        </UiButton>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.suggested {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Not one of its components yet: the edge says that it waits for somebody. */
.suggested__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.suggested__words {
  flex: 1 1 9rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.suggested__by {
  font-size: var(--text-sm);
}

.suggested__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}
</style>
