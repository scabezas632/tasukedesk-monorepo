<script setup lang="ts">
import { computed, ref } from 'vue';
import type { MonitoredService } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import { alertWords } from '../../../utils/monitoring';
import { problemMessageKey } from '../../../utils/problem';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';
import ServiceComponents from './ServiceComponents.vue';
import ServiceName from './ServiceName.vue';

/** A service that came in an alert and nobody said yet what it affects. Choosing saves nothing by itself: the row would leave while several are being chosen. */
const props = defineProps<{ service: MonitoredService; options: ReadonlyArray<{ value: string; label: string }>; now: number; save: (componentIds: string[]) => Promise<void> }>();
const emit = defineEmits<{ remove: [] }>();
const { t, te, locale } = useI18n();
const picked = ref<string[]>([]);
/** Without the ones that somebody removed from the catalog meanwhile. */
const chosen = computed(() => picked.value.filter((id) => props.options.some(({ value }) => value === id)));
const { busy, code, run } = useMonitoringAction();
</script>

<template>
  <li
    class="waiting"
    data-part="waiting-service"
  >
    <div class="waiting__words">
      <ServiceName :name="service.name" />
      <span
        class="waiting__alert"
        data-part="last-alert"
      >{{ alertWords(service, now, locale, t) }}</span>
    </div>
    <div class="waiting__choice">
      <ServiceComponents
        v-if="options.length > 0"
        :name="service.name"
        :model-value="chosen"
        :options="options"
        @update:model-value="picked = $event"
      />
      <UiButton
        v-if="chosen.length > 0"
        variant="secondary"
        data-part="save-components"
        :aria-label="t('shirase.monitoring.services.saveOf', { name: service.name })"
        :busy="busy"
        @click="run(() => save(chosen))"
      >
        {{ t('common.save') }}
      </UiButton>
    </div>
    <UiButton
      class="waiting__remove"
      variant="icon"
      data-part="remove-waiting"
      :aria-label="t('shirase.monitoring.services.removeOf', { name: service.name })"
      @click="emit('remove')"
    >
      <UiIcon name="trash" />
    </UiButton>
    <UiNotice
      v-if="code"
      class="waiting__error"
      tone="error"
      compact
    >
      {{ t(problemMessageKey(code, (key) => te(key))) }}
    </UiNotice>
  </li>
</template>

<style scoped>
.waiting {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
}

.waiting__words {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  min-width: 0;
}

.waiting__alert {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.waiting__choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.waiting__remove {
  grid-column: 3;
}

.waiting__error {
  grid-column: 1 / -1;
}

/* On a phone the choice goes under the name. */
@media (max-width: 47.99rem) {
  .waiting {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .waiting__remove {
    grid-area: 1 / 2;
  }

  .waiting__choice {
    grid-area: 2 / 1 / auto / -1;
  }

  .waiting__choice:empty {
    display: none;
  }
}
</style>
