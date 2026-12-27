<script setup lang="ts">
import { computed } from 'vue';
import type { MonitoringSignal } from '@tasuke/sdk';
import { bulletinPath } from '../../../utils/bulletins';
import { deedWords } from '../../../utils/monitoring';
import UiIcon from '../../ui/UiIcon.vue';

/** What a signal did, with the way to its bulletin, or why it did nothing. The title of a bulletin and the word of a tool are somebody else's text: interpolated as text. */
const props = defineProps<{ signal: MonitoringSignal }>();
const { t } = useI18n();

const deed = computed(() => (props.signal.outcome === null ? undefined : deedWords(props.signal.outcome, t)));
/** What somebody has to do something about: it was ignored, or its alert found no room for a draft. */
const warns = computed(() => props.signal.ignored !== null || props.signal.outcome?.did === 'NO_ROOM');
</script>

<template>
  <span
    class="did"
    data-part="did"
  >
    <UiIcon
      v-if="warns"
      class="did__warning"
      name="triangle-alert"
      :size="16"
    />
    <span v-if="signal.ignored"><strong>{{ t('shirase.monitoring.signals.ignoredLead') }}</strong> {{ t(`shirase.monitoring.signals.${signal.ignored}`, { word: signal.word ?? '' }) }}</span>
    <span v-else-if="deed">{{ deed.before }}<NuxtLink
      v-if="deed.bulletin"
      class="did__bulletin"
      :to="bulletinPath(deed.bulletin.id)"
    >{{ deed.bulletin.name }}</NuxtLink>{{ deed.after }}</span>
    <span
      v-else
      class="cfg-muted"
    >{{ t('shirase.monitoring.signals.outcome.pending') }}</span>
  </span>
</template>

<style scoped>
.did {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
}

.did__warning {
  flex: none;
  margin-top: 0.2em;
  color: var(--color-warning-line);
}

.did__bulletin {
  font-weight: 600;
  color: var(--color-action-text);
  text-decoration: underline;
}
</style>
