<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BulletinAlerts } from '@tasuke/sdk';
import { alertsLine } from '../../utils/bulletin-alerts';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import AlertsDialog from './AlertsDialog.vue';

/** ADR-0173 §6: what the monitoring says of a draft, in one line, with the way to its alerts one by one. The short version of a phone puts the `line` in one place and the `way` in another. */
const props = withDefaults(defineProps<{ alerts: BulletinAlerts; now: number; line?: boolean; way?: boolean }>(), { line: true, way: true });
const { t, locale } = useI18n();
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const open = ref(false);
</script>

<template>
  <div
    class="told"
    data-part="draft-alerts"
  >
    <p
      v-if="line"
      class="cfg-muted told__line"
    >
      <UiIcon
        name="bell"
        :size="16"
      />{{ alertsLine(alerts, saying) }}
    </p>
    <UiButton
      v-if="way && alerts.latest.length > 0"
      variant="quiet"
      data-part="see-alerts"
      @click="open = true"
    >
      {{ t('shirase.bulletins.alerts.see') }}
    </UiButton>
    <AlertsDialog
      v-if="way"
      :open="open"
      :title="t('shirase.bulletins.alerts.title')"
      :alerts="alerts"
      :now="now"
      @close="open = false"
    />
  </div>
</template>

<style scoped>
.told {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.told__line {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.told__line :deep(svg) {
  flex: none;
  margin-top: 0.15em;
}
</style>
