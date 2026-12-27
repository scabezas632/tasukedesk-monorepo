<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BulletinAlerts } from '@tasuke/sdk';
import { activeWords, alertsTitle } from '../../utils/bulletin-alerts';
import UiButton from '../ui/UiButton.vue';
import AlertsDialog from './AlertsDialog.vue';
import AlertTag from './AlertTag.vue';

/** ADR-0173 §6, beside a published incident: its newest alerts, with when each was active and whether it still is. All of them, and what finds one in its tool, are in the dialog. */
const props = defineProps<{ alerts: BulletinAlerts; now: number }>();
const { t, locale } = useI18n();
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const title = computed(() => alertsTitle(props.alerts, saying.value));

const SHOWN = 5;
const shown = computed(() => props.alerts.latest.slice(0, SHOWN));
const open = ref(false);
</script>

<template>
  <section
    class="cfg-card fired"
    data-part="side-alerts"
  >
    <h2>{{ title }}</h2>
    <ul class="fired__list">
      <li
        v-for="alert in shown"
        :key="alert.id"
        class="fired__row"
        data-part="side-alert"
      >
        <div class="fired__words">
          <code
            v-for="name in alert.services.names"
            :key="name"
            class="fired__service"
          >{{ name }}</code>
          <span
            v-if="alert.services.more > 0"
            class="cfg-muted fired__small"
          >{{ t('shirase.monitoring.signals.more', { count: alert.services.more }) }}</span>
          <span
            class="cfg-muted fired__small"
            data-part="span"
          >{{ activeWords(alert, saying) }}</span>
        </div>
        <AlertTag :active="alert.recoveredAt === null">
          {{ t(`shirase.bulletins.alerts.${alert.recoveredAt === null ? 'activeNow' : 'recoveredNow'}`) }}
        </AlertTag>
      </li>
    </ul>
    <p class="fired__see">
      <UiButton
        variant="quiet"
        data-part="see-alerts"
        @click="open = true"
      >
        {{ alerts.total > shown.length ? t('shirase.bulletins.alerts.seeAll', { count: alerts.total }) : t('shirase.bulletins.alerts.see') }}
      </UiButton>
    </p>
    <AlertsDialog
      :open="open"
      :title="title"
      :alerts="alerts"
      :now="now"
      @close="open = false"
    />
  </section>
</template>

<style scoped>
.fired > h2 {
  font-size: var(--text-sm);
}

.fired__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.fired__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-block: var(--space-2);
}

.fired__row + .fired__row {
  border-block-start: 1px solid var(--color-line);
}

.fired__words {
  display: grid;
  flex: 1 1 9rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.fired__service {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  font-weight: 700;
}

.fired__small {
  font-size: var(--text-sm);
}

/* The words of the button start where the rest of the card does. */
.fired__see {
  margin-inline-start: calc(var(--space-4) * -1);
}
</style>
