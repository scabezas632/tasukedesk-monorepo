<script setup lang="ts">
import { computed } from 'vue';
import type { PersonalDataRequest } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { requestDayWords, dueWords, presses, progressOf, progressWords, requestPath } from '../../utils/privacy-requests';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0191 §1: the requests, each with what it waits for and until when; the closed ones, with how they ended. Nobody is named in a closed one, so it has no column for the person. */
const props = defineProps<{ requests: readonly PersonalDataRequest[]; closed: boolean; now: number }>();
const { t, locale } = useI18n();

const rows = computed(() =>
  props.requests.map((request) => ({
    id: request.id,
    number: request.number,
    kind: t(`privacy.kindOptions.${request.kind}`),
    person: request.person?.name ?? request.person?.email ?? '',
    email: request.person?.name ? request.person.email : '',
    progress: progressWords(request, props.now, locale.value, t),
    stopped: progressOf(request, props.now) === 'STOPPED',
    day: request.outcome === null ? requestDayWords(request.dueOn, locale.value) : formatDate(request.outcome.at, locale.value),
    due: dueWords(request.dueOn, props.now, t),
    presses: presses(request.dueOn, props.now),
  })),
);
const columns = computed(() => (props.closed ? ['request', 'outcome', 'closedAt'] : ['request', 'person', 'progress', 'due']).map((column) => t(`privacy.columns.${column}`)));
</script>

<template>
  <table class="cfg-table">
    <thead>
      <tr>
        <th
          v-for="column in columns"
          :key="column"
          scope="col"
        >
          {{ column }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="row in rows"
        :key="row.id"
        data-part="request-row"
      >
        <td>
          <NuxtLink
            class="request"
            :to="requestPath(row.id)"
          >
            {{ row.number }}
          </NuxtLink>
          <p class="cfg-muted">
            {{ row.kind }}
          </p>
        </td>
        <td
          v-if="!closed"
          :data-label="t('privacy.columns.person')"
          class="person"
        >
          <p>{{ row.person }}</p>
          <p
            v-if="row.email"
            class="cfg-muted"
          >
            {{ row.email }}
          </p>
        </td>
        <td :data-label="t(closed ? 'privacy.columns.outcome' : 'privacy.columns.progress')">
          <span
            class="words"
            :class="{ 'words--presses': row.stopped }"
            data-part="progress"
          ><UiIcon
            v-if="row.stopped"
            name="triangle-alert"
            :size="16"
          />{{ row.progress }}</span>
        </td>
        <td
          v-if="closed"
          :data-label="t('privacy.columns.closedAt')"
        >
          {{ row.day }}
        </td>
        <td
          v-else
          :data-label="t('privacy.columns.due')"
          data-part="due"
          :data-presses="row.presses ? 'true' : 'false'"
        >
          <p>{{ row.day }}</p>
          <p
            class="words"
            :class="row.presses ? 'words--presses' : 'cfg-muted'"
          >
            <UiIcon
              v-if="row.presses"
              name="clock"
              :size="16"
            />{{ row.due }}
          </p>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.request {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  font-family: var(--font-title);
  font-weight: 700;
  color: var(--color-action-text);
}

p {
  margin: 0;
}

.person {
  overflow-wrap: anywhere;
}

.words {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}

.words--presses {
  font-weight: 600;
  color: var(--color-error-line);
}

@media (max-width: 47.99rem) {
  .request {
    min-height: var(--tap);
  }
}
</style>
