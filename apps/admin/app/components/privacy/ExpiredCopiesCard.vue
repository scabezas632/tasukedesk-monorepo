<script setup lang="ts">
import { computed, ref } from 'vue';
import { isTriedAgain, reasonWords, type ExpiredCopiesAction, type StoppedGroup } from '../../utils/external-copies';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import CopyList from './CopyList.vue';

/** ADR-0191 §6, §7: what Tasuke Desk could not remove outside of the tickets whose period was over. No request says it, so who attends the requests finds it here. */
const props = defineProps<{ items: readonly StoppedGroup[]; act: (action: ExpiredCopiesAction) => Promise<void> }>();
const { t } = useI18n();

const rows = computed(() =>
  props.items.map((item) => {
    const { destination, reason, count, copies } = item;
    return { ...item, key: `${destination}:${reason}`, name: t(`privacy.external.destinations.${destination}`), total: t('privacy.external.copies', { count }, count), more: count - copies.length };
  }),
);
const sending = ref<string>();
async function send(kind: ExpiredCopiesAction['kind'], { destination, reason, key, copies }: (typeof rows.value)[number]): Promise<void> {
  if (sending.value !== undefined) return;
  sending.value = `${kind}:${key}`;
  await props.act(kind === 'retry' ? { kind, destination, reason } : { kind, destination, reason, ids: copies.map(({ id }) => id) });
  sending.value = undefined;
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.external.expired.title')"
    :purpose="t('privacy.external.expired.purpose')"
    data-part="expired-copies"
  >
    <ul class="stopped">
      <li
        v-for="row in rows"
        :key="row.key"
        class="stopped__one"
        data-part="stopped-copies"
      >
        <p>
          <span class="cfg-strong">{{ row.name }}</span> <span class="cfg-muted">{{ row.total }}</span>
        </p>
        <p>{{ reasonWords(row.reason, row.destination, t) }}</p>
        <CopyList
          :destination="row.destination"
          :copies="row.copies"
        />
        <p
          v-if="row.more > 0"
          class="cfg-muted"
        >
          {{ t('privacy.external.expired.more', { count: row.more }, row.more) }}
        </p>
        <div class="stopped__actions">
          <UiButton
            v-if="isTriedAgain(row.reason)"
            variant="secondary"
            data-part="retry-expired"
            :busy="sending === `retry:${row.key}`"
            :aria-label="t('privacy.external.retryOf', { destination: row.name })"
            @click="send('retry', row)"
          >
            {{ t('privacy.external.retry') }}
          </UiButton>
          <UiButton
            variant="secondary"
            data-part="erased-expired"
            :busy="sending === `erased:${row.key}`"
            :aria-label="t('privacy.external.erasedOf', { destination: row.name })"
            @click="send('erased', row)"
          >
            {{ t('privacy.external.erased') }}
          </UiButton>
        </div>
      </li>
    </ul>
  </ConfigCard>
</template>

<style scoped>
p {
  margin: 0;
}

.stopped {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.stopped__one {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) 0;
}

.stopped__one + .stopped__one {
  border-top: 1px solid var(--color-line);
}

.stopped__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}
</style>
