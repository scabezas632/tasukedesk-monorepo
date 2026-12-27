<script setup lang="ts">
import { ref } from 'vue';
import type { MonitoringSignal } from '@tasuke/sdk';
import { momentWords } from '../../../utils/bulletins';
import UiIcon from '../../ui/UiIcon.vue';
import ServiceName from './ServiceName.vue';

/** The signals of a connection. A word and the names of services are somebody else's text: interpolated as text, never as anything else. */
defineProps<{ signals: readonly MonitoringSignal[]; now: number }>();
const { t, locale } = useI18n();
const SHOWN = 5;
const whole = ref<ReadonlySet<string>>(new Set());
function toggle(id: string): void {
  const next = new Set(whole.value);
  if (!next.delete(id)) next.add(id);
  whole.value = next;
}
const COLUMNS = ['time', 'signal', 'services', 'did'] as const;
</script>

<template>
  <table
    class="cfg-table signals"
    role="table"
  >
    <thead role="rowgroup">
      <tr role="row">
        <th
          v-for="column in COLUMNS"
          :key="column"
          :class="`signals__${column}`"
          role="columnheader"
          scope="col"
        >
          {{ t(`shirase.monitoring.signals.${column}`) }}
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr
        v-for="signal in signals"
        :key="signal.id"
        role="row"
        data-part="signal"
      >
        <td
          role="cell"
          :data-label="t('shirase.monitoring.signals.time')"
        >
          {{ momentWords(signal.receivedAt, now, locale) }}
        </td>
        <td
          role="cell"
          :data-label="t('shirase.monitoring.signals.signal')"
        >
          <span
            v-if="signal.kind"
            class="signals__kind"
          ><UiIcon
            :name="signal.kind === 'FIRED' ? 'bell' : 'check'"
            :size="16"
          />{{ t(`shirase.monitoring.signals.${signal.kind}`) }}</span>
          <code
            v-else-if="signal.word"
            class="signals__word"
          >{{ signal.word }}</code>
          <span
            v-else
            class="cfg-muted"
          >{{ t(`shirase.monitoring.signals.${signal.ignored === 'TOO_LARGE' ? 'tooLarge' : 'unreadable'}`) }}</span>
        </td>
        <td
          role="cell"
          :data-label="t('shirase.monitoring.signals.services')"
        >
          <span
            v-if="signal.services.length === 0"
            class="cfg-muted"
          >{{ t('shirase.monitoring.signals.none') }}</span>
          <div
            v-else
            class="signals__chips"
          >
            <ServiceName
              v-for="(service, index) in whole.has(signal.id) ? signal.services : signal.services.slice(0, SHOWN)"
              :key="index"
              :name="service"
            />
            <button
              v-if="signal.services.length > SHOWN"
              class="signals__more"
              type="button"
              data-part="more-services"
              :aria-expanded="whole.has(signal.id)"
              @click="toggle(signal.id)"
            >
              {{ t('shirase.monitoring.signals.more', { count: signal.services.length - SHOWN }) }}
            </button>
          </div>
        </td>
        <td
          role="cell"
          :data-label="t('shirase.monitoring.signals.did')"
        >
          <span
            v-if="signal.ignored === null"
            class="signals__did"
          >{{ t('shirase.monitoring.signals.taken') }}</span>
          <span
            v-else
            class="signals__did signals__did--ignored"
          ><UiIcon
            class="signals__warning"
            name="triangle-alert"
            :size="16"
          /><span><strong>{{ t('shirase.monitoring.signals.ignoredLead') }}</strong> {{ t(`shirase.monitoring.signals.${signal.ignored}`, { word: signal.word ?? '' }) }}</span></span>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.signals {
  border: 0;
  box-shadow: none;
  overflow-wrap: anywhere;
}

.signals__time {
  width: 7rem;
}

.signals__signal {
  width: 9.5rem;
}

.signals__services {
  width: 35%;
}

.signals__kind,
.signals__did--ignored {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
}

.signals__kind {
  align-items: center;
}

.signals__warning {
  flex: none;
  margin-top: 0.2em;
  color: var(--color-warning-line);
}

.signals__word {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.signals__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.signals__more {
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font-weight: 600;
  color: var(--color-action-text);
  text-decoration: underline;
  background: transparent;
  border: 0;
  cursor: pointer;
}
</style>
