<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { TicketTimeInStatus } from '@tasuke/sdk';
import { formatDuration } from '../../utils/durations';
import { problemCode } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import TimeInStatusIntervals from './TimeInStatusIntervals.vue';

/**
 * The time a ticket spent in each status (ADR-0114), for whoever may read the ticket. It is read only when the agent opens the section, so a ticket that is only read costs nothing more. Totals
 * are per status in wall-clock and business time; the intervals follow in order, the system ones (triage, discarded) marked and never summed. A pending ticket has not reached the projection yet and
 * an imported one is never measured: each says so. A ticket created by a move shows its direct origin apart, with a link to it; opening it still follows the normal read rules (ADR-0063), and the time
 * of the two tickets is never added.
 */
const props = defineProps<{ ticketId: string }>();
const { t } = useI18n();
const api = useApi();
const bodyId = useId();

const open = ref(false);
const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const view = ref<TicketTimeInStatus>();
const error = ref<unknown>();
let generation = 0;

async function load(): Promise<void> {
  const mine = ++generation;
  const ticketId = props.ticketId;
  status.value = 'loading';
  try {
    const answer = await api<TicketTimeInStatus>(`/api/tickets/${encodeURIComponent(ticketId)}/time-in-status`);
    if (mine !== generation) return;
    view.value = answer;
    status.value = 'ready';
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    status.value = 'error';
  }
}

function toggle(): void {
  open.value = !open.value;
  if (open.value && status.value === 'idle') void load();
}

// Another ticket (j, k, a swipe) drops what belonged to the one before; if the section is open it reads the new one.
watch(
  () => props.ticketId,
  () => {
    generation++;
    view.value = undefined;
    status.value = 'idle';
    if (open.value) void load();
  },
);

const statusLabel = (total: TicketTimeInStatus['totals'][number]): string => total.statusName ?? t(`tickets.category.${total.statusCategory}`);
const measured = computed(() => view.value?.measurement === 'MEASURED');
</script>

<template>
  <section
    class="tis"
    data-part="time-in-status"
  >
    <h3 class="tis__title">
      <button
        type="button"
        class="tis__toggle"
        data-part="toggle"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="bodyId"
        @click="toggle"
      >
        {{ t('tickets.timeInStatus.title') }}
      </button>
    </h3>
    <div
      v-if="open"
      :id="bodyId"
      class="tis__body"
    >
      <UiState
        v-if="status === 'loading' || status === 'idle'"
        kind="loading"
        compact
      />
      <UiState
        v-else-if="status === 'error'"
        kind="error"
        :title="t('tickets.timeInStatus.loadError')"
        :code="problemCode(error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="retry"
            @click="load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <template v-else-if="view">
        <p
          v-if="view.measurement === 'PENDING'"
          class="tis__note"
          data-part="pending"
        >
          {{ t('tickets.timeInStatus.pending') }}
        </p>
        <p
          v-else-if="view.measurement === 'IMPORTED'"
          class="tis__note"
          data-part="imported"
        >
          {{ t('tickets.timeInStatus.imported') }}
        </p>
        <template v-if="measured">
          <p
            v-if="view.intervals.length === 0"
            class="tis__note"
            data-part="empty"
          >
            {{ t('tickets.timeInStatus.empty') }}
          </p>
          <template v-else>
            <table
              class="tis__totals"
              data-part="totals"
            >
              <caption class="tis__caption">
                {{ t('tickets.timeInStatus.totals') }}
              </caption>
              <thead>
                <tr>
                  <th scope="col">
                    {{ t('tickets.timeInStatus.status') }}
                  </th>
                  <th scope="col">
                    {{ t('tickets.timeInStatus.wallClock') }}
                  </th>
                  <th scope="col">
                    {{ t('tickets.timeInStatus.business') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="total in view.totals"
                  :key="total.statusId"
                  :data-total="total.statusId"
                >
                  <th scope="row">
                    {{ statusLabel(total) }}
                  </th>
                  <td>{{ formatDuration(total.seconds) }}</td>
                  <td>{{ formatDuration(total.businessSeconds) }}</td>
                </tr>
              </tbody>
            </table>
            <h4 class="tis__sub">
              {{ t('tickets.timeInStatus.intervals') }}
            </h4>
            <TimeInStatusIntervals :intervals="view.intervals" />
          </template>
        </template>
        <div
          v-if="view.origin"
          class="tis__origin"
          data-part="origin"
        >
          <h4 class="tis__sub">
            {{ t('tickets.timeInStatus.origin.title') }}
          </h4>
          <p class="tis__note">
            <NuxtLink
              :to="`/inbox/${view.origin.ticketId}`"
              :aria-label="t('tickets.timeInStatus.origin.open', { number: view.origin.number })"
            >
              {{ view.origin.number }}
            </NuxtLink>
            <template v-if="view.origin.productName"> · {{ view.origin.productName }}</template>
            — {{ t('tickets.timeInStatus.origin.note') }}
          </p>
          <TimeInStatusIntervals :intervals="view.origin.intervals" />
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.tis {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.tis__title {
  font-size: var(--text-md);
}

.tis__toggle {
  min-height: var(--tap);
  padding: 0;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.tis__body {
  display: grid;
  gap: var(--space-2);
}

.tis__note,
.tis__caption {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.tis__caption {
  text-align: start;
}

.tis__sub {
  font-size: var(--text-sm);
  font-weight: 700;
}

.tis__totals {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
}

.tis__totals th,
.tis__totals td {
  padding: var(--space-1) var(--space-2) var(--space-1) 0;
  text-align: start;
}

.tis__origin {
  display: grid;
  gap: var(--space-1);
  padding-top: var(--space-2);
  border-top: 1px dashed var(--color-line-strong);
}
</style>
