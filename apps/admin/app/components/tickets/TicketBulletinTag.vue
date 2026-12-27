<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { Bulletin } from '@tasuke/sdk';
import { bulletinIcon, bulletinPath, worstImpact } from '../../utils/bulletins';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0173 §5: the bulletin of a ticket under its customer, all of it a link. It is read by its id; unread, it still opens. */
const props = defineProps<{ bulletinId: string }>();
const { t } = useI18n();
const api = useApi();

const bulletin = shallowRef<Bulletin>();
watch(
  () => props.bulletinId,
  async (id) => {
    bulletin.value = undefined;
    try {
      const read = await api<Bulletin>(`/api/bulletins/${encodeURIComponent(id)}`);
      if (id === props.bulletinId) bulletin.value = read;
    } catch {
      // The tag says «Comunicado» and its page says why it cannot be read.
    }
  },
  { immediate: true },
);
const title = computed(() => bulletin.value?.title ?? t('shirase.bulletins.tag.name'));
/** The colour of the mark of an open incident; the icon and the words carry it too. */
const tone = computed(() => {
  const read = bulletin.value;
  return read === undefined || read.closedAt !== null ? undefined : worstImpact(read.components)?.toLowerCase();
});
</script>

<template>
  <NuxtLink
    class="bulletin"
    :class="tone && `bulletin--${tone}`"
    data-part="ticket-bulletin"
    :to="bulletinPath(bulletinId)"
    :aria-label="t('shirase.bulletins.tag.of', { title })"
  >
    <UiIcon
      v-if="bulletin"
      class="bulletin__mark"
      :name="bulletinIcon(bulletin)"
      :size="16"
    />
    <span class="bulletin__title">{{ title }}</span>
    <UiIcon
      name="chevron-right"
      :size="16"
    />
  </NuxtLink>
</template>

<style scoped>
.bulletin {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
  min-height: var(--tap);
  padding-inline: var(--space-3);
  font-size: var(--text-sm);
  font-weight: 700;
  color: inherit;
  text-decoration: none;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.bulletin > :deep(svg) {
  flex: none;
}

.bulletin--down .bulletin__mark {
  color: var(--color-error-line);
}

.bulletin--degraded .bulletin__mark {
  color: var(--color-warning-line);
}

.bulletin__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
