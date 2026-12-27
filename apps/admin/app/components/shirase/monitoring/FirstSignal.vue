<script setup lang="ts">
import { computed, ref } from 'vue';
import type { MonitoringSignal } from '@tasuke/sdk';
import { momentWords } from '../../../utils/bulletins';
import { connectionPath, namesItsLabel, testCommand } from '../../../utils/monitoring';
import type { MonitoringTool } from '../../../utils/monitoring';
import UiButton from '../../ui/UiButton.vue';
import UiNotice from '../../ui/UiNotice.vue';
import CopyBlock from './CopyBlock.vue';

/** The third block of the guided page: what has arrived since the connection was made. `signal` is the first one taken, else the last one ignored; `unread`: the last time it was asked, there was no answer. */
const props = defineProps<{ connectionId: string; tool: MonitoringTool; url: string; secret: string; signal?: MonitoringSignal; timedOut: boolean; unread: boolean; now: number }>();
const { t, locale } = useI18n();
const terminal = ref(false);

const state = computed(() => {
  if (props.signal) return props.signal.ignored === null ? 'taken' : 'ignored';
  return props.timedOut ? 'timeout' : 'waiting';
});
const TONES = { waiting: 'info', taken: 'success', ignored: 'warning', timeout: 'info' } as const;

const title = computed(() => {
  if (state.value === 'taken') return t('shirase.monitoring.first.taken', { time: momentWords(props.signal!.receivedAt, props.now, locale.value) });
  return t(`shirase.monitoring.first.${state.value}`);
});
const text = computed(() => {
  if (state.value === 'taken') return t('shirase.monitoring.first.works');
  if (state.value === 'timeout') return t('shirase.monitoring.first.timeoutText');
  if (state.value === 'waiting') {
    return props.tool === 'OTHER' ? t('shirase.monitoring.first.waitingTextOther') : t('shirase.monitoring.first.waitingText', { tool: t(`shirase.monitoring.tools.${props.tool}`) });
  }
  const { ignored, word } = props.signal!;
  if (ignored === 'UNKNOWN_WORD') return t('shirase.monitoring.first.ignoredWord', { word: word ?? '' });
  if (ignored === 'NO_SERVICE') return t('shirase.monitoring.first.ignoredNoService');
  if (ignored === 'TOO_LARGE') return t('shirase.monitoring.signals.TOO_LARGE');
  return t(`shirase.monitoring.first.${namesItsLabel(props.tool) ? 'ignoredUnreadableOwn' : 'ignoredUnreadable'}`);
});
const arrived = computed(() => props.signal !== undefined);
</script>

<template>
  <div
    class="first"
    data-part="first-signal"
    :data-state="state"
  >
    <UiNotice
      v-if="unread"
      tone="warning"
      data-part="unread"
    >
      {{ t('shirase.monitoring.first.unread') }}
    </UiNotice>
    <UiNotice
      :tone="TONES[state]"
      :title="title"
    >
      <span class="first__text">{{ text }}</span>
      <template #actions>
        <UiButton
          v-if="state === 'timeout'"
          variant="secondary"
          data-part="terminal"
          :aria-expanded="terminal"
          @click="terminal = !terminal"
        >
          {{ t('shirase.monitoring.first.terminal') }}
        </UiButton>
        <NuxtLink
          class="first__later"
          data-part="later"
          :to="connectionPath(connectionId)"
        >
          {{ t(arrived ? 'shirase.monitoring.first.open' : 'shirase.monitoring.first.later') }}
        </NuxtLink>
      </template>
    </UiNotice>
    <div
      v-if="terminal && state === 'timeout'"
      data-part="command"
    >
      <CopyBlock
        :label="t('shirase.monitoring.first.command')"
        :value="testCommand(url, secret)"
      />
    </div>
  </div>
</template>

<style scoped>
.first {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.first__text {
  overflow-wrap: anywhere;
}

.first__later {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  font-size: var(--text-base);
  color: var(--color-action-text);
  text-decoration: none;
  background: var(--color-surface);
  border: 1px solid var(--color-action-text);
  border-radius: var(--radius-md);
}
</style>
