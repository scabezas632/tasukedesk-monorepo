<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { CannedResponseHistory, ProductAgent } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import { problemCode } from '../../utils/problem';
import { historyRows } from '../../utils/quick-replies';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * The history of a product or team quick reply (ADR-0080 §10): who changed it, what kind of change and when, newest first, read from its audit entries. Never its title or its
 * text. An agent the product's directory cannot name is said as such, never by an id.
 */
const props = defineProps<{ replyId: string; agents: readonly ProductAgent[]; load: (id: string) => Promise<CannedResponseHistory> }>();
const { t, locale } = useI18n();

const status = ref<'loading' | 'ready' | 'error'>('loading');
const code = ref<string>();
const history = ref<CannedResponseHistory>({ items: [] });
const rows = computed(() => historyRows(history.value.items, props.agents));

async function read(): Promise<void> {
  status.value = 'loading';
  try {
    history.value = await props.load(props.replyId);
    status.value = 'ready';
  } catch (error) {
    code.value = problemCode(error);
    status.value = 'error';
  }
}
onMounted(() => void read());
</script>

<template>
  <div
    class="qr-history"
    data-part="quick-reply-history"
  >
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      compact
      :title="t('common.loading')"
    />
    <div
      v-else-if="status === 'error'"
      data-part="quick-reply-history-error"
    >
      <UiState
        kind="error"
        compact
        :code="code"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="quick-reply-history-retry"
            @click="read"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
    </div>
    <p
      v-else-if="rows.length === 0"
      class="qr-history__none"
    >
      {{ t('config.quickReplies.history.none') }}
    </p>
    <ol
      v-else
      class="qr-history__list"
    >
      <li
        v-for="(row, index) in rows"
        :key="`${row.occurredAt}-${index}`"
        class="qr-history__entry"
        data-part="quick-reply-history-entry"
        :data-change="row.change"
      >
        <span class="qr-history__change">{{ t(`config.quickReplies.history.change.${row.change}`) }}</span>
        <span>{{ row.who ?? t('config.quickReplies.history.unknownActor') }}</span>
        <time
          class="qr-history__when"
          :datetime="row.occurredAt"
        >{{ formatDateTime(row.occurredAt, locale) }}</time>
      </li>
    </ol>
    <p class="qr-history__note">
      {{ t('config.quickReplies.history.note') }}
    </p>
  </div>
</template>

<style scoped>
.qr-history {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.qr-history__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.qr-history__entry {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  padding-block-end: var(--space-2);
  border-block-end: 1px solid var(--color-line);
}

.qr-history__change {
  font-weight: 600;
}

.qr-history__when,
.qr-history__none,
.qr-history__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
