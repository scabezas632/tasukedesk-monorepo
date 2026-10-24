<script setup lang="ts">
import { computed } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { bulkAnnouncementText, bulkRefusalText } from '../../utils/ticket-bulk-actions';
import type { BulkOutcome } from '../../utils/ticket-bulk-actions';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * What a bulk action is doing or did, under the line of the selection bar (ADR-0084 §7), presentational: while it applies, that it does (a polite status); then the summary of the
 * last action, how many tickets changed, stayed as they were and were refused, each refused ticket by its number (or in words, when the list did not hold it) with its reason in words, and after «Relacionar» a link to the main
 * ticket to send the common reply from it (`mainLink`). A refusal of the whole action is an alert with its reason. `dismiss` asks to close the summary.
 */
const props = defineProps<{ applying: { count: number } | undefined; outcome: BulkOutcome | undefined; mainLink: RouteLocationRaw | undefined }>();
defineEmits<{ dismiss: [] }>();
const { t, te } = useI18n();
const has = (key: string): boolean => te(key);

const title = computed(() => {
  const outcome = props.outcome;
  if (outcome?.kind !== 'applied') return '';
  return outcome.type === 'RESTORE' ? t('inbox.bulk.result.titleRestore') : t('inbox.bulk.result.title', { action: t(`inbox.bulk.action.${outcome.type}`), value: outcome.value });
});
</script>

<template>
  <p
    v-if="applying !== undefined"
    class="bulk-result__applying"
    role="status"
    data-part="bulk-applying"
  >
    {{ t('inbox.bulk.applying', { n: applying.count }, applying.count) }}
  </p>
  <div
    v-else-if="outcome !== undefined"
    class="bulk-result"
    :class="{ 'bulk-result--failed': outcome.kind === 'failed' }"
    data-part="bulk-result"
  >
    <p
      v-if="outcome.kind === 'failed'"
      class="bulk-result__failed"
      role="alert"
      data-part="bulk-failed"
    >
      {{ bulkAnnouncementText(outcome, t, has) }}
    </p>
    <div
      v-else
      class="bulk-result__body"
    >
      <h2
        class="bulk-result__title"
        data-part="bulk-result-title"
      >
        {{ title }}
      </h2>
      <ul class="bulk-result__counts">
        <li data-part="bulk-changed">
          {{ t('inbox.bulk.result.changed', { n: outcome.changed }) }}
        </li>
        <li data-part="bulk-unchanged">
          {{ t('inbox.bulk.result.unchanged', { n: outcome.unchanged }) }}
        </li>
        <li data-part="bulk-refused">
          {{ t('inbox.bulk.result.refused', { n: outcome.refused.length }) }}
        </li>
      </ul>
      <template v-if="outcome.refused.length > 0">
        <ul
          class="bulk-result__refusals"
          :aria-label="t('inbox.bulk.result.refusedList')"
        >
          <li
            v-for="refusal in outcome.refused"
            :key="refusal.ticketId"
            data-part="bulk-refusal"
          >
            {{ t('inbox.bulk.result.refusedItem', { number: refusal.number ?? t('inbox.bulk.result.unknownTicket'), reason: bulkRefusalText(refusal, t, has) }) }}
          </li>
        </ul>
        <p class="bulk-result__kept">
          {{ t('inbox.bulk.result.keptSelected') }}
        </p>
      </template>
      <NuxtLink
        v-if="outcome.main !== undefined && mainLink !== undefined"
        class="bulk-result__main"
        data-part="bulk-open-main"
        :to="mainLink"
      >
        {{ t('inbox.bulk.result.openMain', { number: outcome.main.number }) }}
      </NuxtLink>
    </div>
    <UiButton
      variant="icon"
      class="bulk-result__dismiss"
      data-part="bulk-dismiss"
      :aria-label="t('inbox.bulk.result.dismiss')"
      @click="$emit('dismiss')"
    >
      <UiIcon
        name="x"
        :size="18"
      />
    </UiButton>
  </div>
</template>

<style scoped>
.bulk-result__applying {
  font-weight: 600;
}

.bulk-result {
  display: flex;
  align-items: start;
  gap: var(--space-2);
  padding-block-start: var(--space-2);
  border-top: 1px solid var(--color-line);
}

.bulk-result__body,
.bulk-result__failed {
  flex: 1 1 auto;
  min-width: 0;
}

.bulk-result__body {
  display: grid;
  gap: var(--space-1);
}

.bulk-result__failed {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-md);
}

.bulk-result__title {
  font-size: var(--text-sm);
  font-weight: 700;
}

.bulk-result__counts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}

.bulk-result__refusals {
  margin: 0;
  padding-inline-start: var(--space-4);
  font-size: var(--text-sm);
}

.bulk-result__kept {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.bulk-result__main {
  justify-self: start;
  font-weight: 700;
  color: var(--color-action);
}

.bulk-result__dismiss {
  flex: none;
}
</style>
