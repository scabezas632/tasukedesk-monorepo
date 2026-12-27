<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BulletinAlerts } from '@tasuke/sdk';
import { alertsLine, atWords } from '../../utils/bulletin-alerts';
import { momentWords } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import AlertTag from './AlertTag.vue';
import ServiceName from './monitoring/ServiceName.vue';

/** ADR-0173 §6: what the monitoring says of a draft, in one line, and its alerts one by one in a dialog. It is for the team: a customer reads nothing of it. */
const props = defineProps<{ alerts: BulletinAlerts; now: number }>();
const { t, locale } = useI18n();
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const open = ref(false);

const several = computed(() => props.alerts.sources.length > 1);
const heads = computed(() => ({
  services: t('shirase.bulletins.alerts.columns.services'),
  fired: t('shirase.bulletins.alerts.columns.fired'),
  now: t('shirase.bulletins.alerts.columns.now'),
  // An identifier is of one tool, named here when all of them are of the same.
  identifier: props.alerts.sources.length === 1 ? t('shirase.bulletins.alerts.identifierIn', { source: props.alerts.sources[0] }) : t('shirase.bulletins.alerts.columns.identifier'),
}));
const firedWords = ({ firstFiredAt, times }: BulletinAlerts['latest'][number]): string =>
  t('shirase.bulletins.alerts.times', { when: momentWords(firstFiredAt, props.now, locale.value), count: times }, times);
</script>

<template>
  <div
    class="alerts"
    data-part="draft-alerts"
  >
    <p class="cfg-muted alerts__line">
      <UiIcon
        name="bell"
        :size="16"
      />{{ alertsLine(alerts, saying) }}
    </p>
    <UiButton
      v-if="alerts.latest.length > 0"
      variant="quiet"
      data-part="see-alerts"
      @click="open = true"
    >
      {{ t('shirase.bulletins.alerts.see') }}
    </UiButton>
    <UiDialog
      class="alerts__dialog"
      :open="open"
      :title="t('shirase.bulletins.alerts.title')"
      sheet
      @close="open = false"
    >
      <div
        v-if="open"
        class="alerts__list"
        role="group"
        tabindex="0"
        :aria-label="t('shirase.bulletins.alerts.title')"
      >
        <table
          class="cfg-table alerts__table"
          role="table"
        >
          <thead role="rowgroup">
            <tr role="row">
              <th
                v-for="(label, column) in heads"
                :key="column"
                role="columnheader"
                scope="col"
              >
                {{ label }}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr
              v-for="alert in alerts.latest"
              :key="alert.id"
              role="row"
              data-part="alert-row"
            >
              <td
                role="cell"
                :data-label="heads.services"
              >
                <div class="alerts__services">
                  <ServiceName
                    v-for="name in alert.services.names"
                    :key="name"
                    :name="name"
                  />
                  <span
                    v-if="alert.services.more > 0"
                    class="cfg-muted"
                  >{{ t('shirase.monitoring.signals.more', { count: alert.services.more }) }}</span>
                </div>
              </td>
              <td
                role="cell"
                :data-label="heads.fired"
              >
                {{ firedWords(alert) }}
              </td>
              <td
                role="cell"
                :data-label="heads.now"
              >
                <AlertTag :active="alert.recoveredAt === null">
                  {{ t(`shirase.bulletins.alerts.${alert.recoveredAt === null ? 'activeNow' : 'recoveredNow'}`) }}
                </AlertTag>
                <span
                  v-if="alert.recoveredAt"
                  class="cfg-muted alerts__small alerts__when"
                >{{ ` ${atWords(alert.recoveredAt, saying)}` }}</span>
              </td>
              <td
                role="cell"
                :data-label="heads.identifier"
              >
                <code
                  class="alerts__identifier"
                  :title="alert.identifier"
                >{{ alert.identifier }}</code>
                <span
                  v-if="several && alert.source"
                  class="cfg-muted alerts__small"
                >{{ alert.source }}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p
          v-if="alerts.latest.length < alerts.total"
          class="cfg-muted alerts__small"
        >
          {{ t('shirase.bulletins.alerts.newest', { count: alerts.latest.length, total: alerts.total }, alerts.latest.length) }}
        </p>
        <p class="cfg-muted alerts__line">
          <UiIcon
            name="info"
            :size="16"
          />{{ t('shirase.bulletins.alerts.onlyTeam') }}
        </p>
      </div>
    </UiDialog>
  </div>
</template>

<style scoped>
.alerts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.alerts__line {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.alerts__line :deep(svg) {
  flex: none;
  margin-top: 0.15em;
}

.alerts__list {
  display: grid;
  gap: var(--space-3);
  padding-block: var(--space-4);
}

.alerts__table {
  box-shadow: none;
  overflow-wrap: anywhere;
  text-wrap: balance;
}

.alerts__services {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  min-width: 0;
}

.alerts__small {
  font-size: var(--text-sm);
}

/* Beside its state, or whole under it. */
.alerts__when {
  display: inline-block;
}

/* One line, and whole for who copies it into its tool. */
.alerts__identifier {
  display: block;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: all;
}

/* Four columns do not fit in the width of a question. */
@media (min-width: 48rem) {
  .alerts__dialog {
    width: min(48.75rem, calc(100vw - 2rem));
  }
}
</style>
