<script setup lang="ts">
import { computed } from 'vue';
import type { MigrationPass } from '../../utils/ticket-migration-view';
import { ticketPath } from '../../utils/ticket-links';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0142 section 9: how a pass of tickets to the current version goes. While it runs, how many of its tickets were dealt with (passed, or left on their version); when it ends, how many passed
 * and how many changed status, and the tickets that could not pass, by number with a link and the reason in words; a pass that another published version superseded says so. The tickets listed are
 * the first ones the API keeps, so `refusedCount` can be larger than the list.
 */
const props = defineProps<{ pass: MigrationPass }>();
const { t, te } = useI18n();

const done = computed(() => props.pass.passedCount + props.pass.refusedCount);
const more = computed(() => Math.max(0, props.pass.refusedCount - props.pass.refused.length));
const reasonOf = (code: string): string => (te(`config.workflow.migration.reasons.${code}`) && code !== 'unknown' ? t(`config.workflow.migration.reasons.${code}`) : t('config.workflow.migration.reasons.unknown'));
</script>

<template>
  <section
    class="progress"
    data-part="migration"
  >
    <template v-if="pass.state === 'RUNNING'">
      <p
        data-part="running"
        role="status"
      >
        {{ t('config.workflow.migration.running', { done, total: pass.ticketCount }) }}
      </p>
      <progress
        :value="done"
        :max="pass.ticketCount"
      />
    </template>
    <template v-else>
      <UiNotice
        v-if="pass.state === 'SUPERSEDED'"
        tone="info"
        data-part="superseded"
      >
        {{ t('config.workflow.migration.superseded') }}
      </UiNotice>
      <p data-part="result">
        {{ t('config.workflow.migration.completed', { count: pass.passedCount, version: pass.toVersion }, pass.passedCount) }}
        <template v-if="pass.statusChangedCount > 0">
          {{ t('config.workflow.migration.statusChanged', { count: pass.statusChangedCount }, pass.statusChangedCount) }}
        </template>
      </p>
    </template>
    <div
      v-if="pass.state !== 'RUNNING' && pass.refusedCount > 0"
      data-part="refused"
    >
      <p
        class="progress__title"
        data-part="refused-title"
      >
        {{ t('config.workflow.migration.refused', { count: pass.refusedCount }, pass.refusedCount) }}
      </p>
      <ul class="progress__list">
        <li
          v-for="ticket in pass.refused"
          :key="ticket.ticketId"
          data-part="refused-ticket"
        >
          <NuxtLink
            :to="ticketPath(ticket.ticketId)"
            :aria-label="t('config.workflow.migration.ticketLink', { number: ticket.number })"
          >
            {{ ticket.number }}
          </NuxtLink>
          <span aria-hidden="true"> · </span>
          <span>{{ reasonOf(ticket.code) }}</span>
        </li>
      </ul>
      <p
        v-if="more > 0"
        data-part="refused-more"
      >
        {{ t('config.workflow.migration.refusedMore', { count: more }) }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.progress {
  display: grid;
  gap: var(--space-2);
}

.progress progress {
  inline-size: 100%;
}

.progress__title {
  font-weight: 600;
}

.progress__list {
  display: grid;
  gap: var(--space-1);
  padding-inline-start: var(--space-4);
}
</style>
