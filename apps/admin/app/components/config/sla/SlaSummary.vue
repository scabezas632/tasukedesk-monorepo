<script setup lang="ts">
import type { ProductSla } from '@tasuke/sdk';
import { SLA_PRIORITIES, WEEKDAYS } from '../../../utils/sla';
import type { SlaPriority } from '../../../utils/sla';

/**
 * The SLA of a product as a member who does not administer it reads it (ADR-0038): whether it is measured, the pause while on hold, the calendar and every target, with
 * no field to change and nothing to save. The product administrator edits it in SlaPanel.
 */
const props = defineProps<{ settings: ProductSla }>();
const { t } = useI18n();

/** A target in business minutes, in words: «1 h 30 min», «2 h», «45 min». */
function duration(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return t('config.sla.summary.minutes', { minutes });
  return minutes === 0 ? t('config.sla.summary.hours', { hours }) : t('config.sla.summary.hoursMinutes', { hours, minutes });
}
const onOff = (value: boolean): string => t(value ? 'config.sla.summary.on' : 'config.sla.summary.off');
const customerRows = (priority: SlaPriority) => [
  { key: 'firstResponse', value: props.settings.customerTargets[priority].firstResponseMinutes },
  { key: 'resolution', value: props.settings.customerTargets[priority].resolutionMinutes },
];
const levelGroups = () => [
  { id: 'default', title: t('config.sla.levels.default'), targets: props.settings.defaultLevelTargets },
  ...props.settings.levelTargets.map((row) => ({ id: String(row.level), title: t('config.sla.levels.levelOf', { level: row.level }), targets: row.targets })),
];
</script>

<template>
  <section
    class="summary"
    data-part="sla-summary"
    :aria-label="t('config.sla.title')"
  >
    <p
      class="summary__note"
      data-part="sla-read-only"
    >
      {{ t('config.sla.summary.readOnly') }}
    </p>

    <dl class="summary__facts">
      <div data-part="sla-summary-enabled">
        <dt>{{ t('config.sla.enabled') }}</dt>
        <dd>{{ onOff(settings.enabled) }}</dd>
      </div>
      <div data-part="sla-summary-pause">
        <dt>{{ t('config.sla.pauseOnHold') }}</dt>
        <dd>{{ onOff(settings.pauseOnHold) }}</dd>
      </div>
    </dl>
    <p class="summary__note">
      {{ t('config.sla.pauseOnHoldHint') }}
    </p>

    <section class="summary__section">
      <h2 class="summary__heading">
        {{ t('config.sla.calendar.title') }}
      </h2>
      <dl class="summary__facts">
        <div>
          <dt>{{ t('config.sla.calendar.timeZone') }}</dt>
          <dd>{{ settings.calendar.timeZone.replaceAll('_', ' ') }}</dd>
        </div>
      </dl>
      <h3 class="summary__subheading">
        {{ t('config.sla.calendar.schedule') }}
      </h3>
      <dl class="summary__facts">
        <div
          v-for="day in WEEKDAYS"
          :key="day"
          :data-part="`sla-summary-day-${day}`"
        >
          <dt>{{ t(`config.sla.weekday.${day}`) }}</dt>
          <dd>
            {{
              settings.calendar.weeklySchedule[day].length === 0
                ? t('config.sla.calendar.closed')
                : settings.calendar.weeklySchedule[day].map((interval) => `${interval.start}–${interval.end}`).join(', ')
            }}
          </dd>
        </div>
      </dl>
      <h3 class="summary__subheading">
        {{ t('config.sla.calendar.holidays') }}
      </h3>
      <ul
        v-if="settings.calendar.holidays.length > 0"
        class="summary__holidays"
        data-part="sla-summary-holidays"
      >
        <li
          v-for="holiday in settings.calendar.holidays"
          :key="holiday"
        >
          <time :datetime="holiday">{{ holiday }}</time>
        </li>
      </ul>
      <p
        v-else
        class="summary__note"
        data-part="sla-summary-holidays"
      >
        {{ t('config.sla.calendar.noHolidays') }}
      </p>
    </section>

    <section
      class="summary__section"
      data-part="sla-summary-customer"
    >
      <h2 class="summary__heading">
        {{ t('config.sla.targets.title') }}
      </h2>
      <div class="summary__grid">
        <div
          v-for="priority in SLA_PRIORITIES"
          :key="priority"
          class="summary__card"
          :data-priority="priority"
        >
          <h3 class="summary__subheading">
            {{ t(`tickets.priority.${priority}`) }}
          </h3>
          <dl class="summary__facts">
            <div
              v-for="row in customerRows(priority)"
              :key="row.key"
            >
              <dt>{{ t(`config.sla.targets.${row.key}`) }}</dt>
              <dd>{{ duration(row.value) }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>

    <section class="summary__section">
      <h2 class="summary__heading">
        {{ t('config.sla.levels.title') }}
      </h2>
      <div
        v-for="group in levelGroups()"
        :key="group.id"
        class="summary__level"
        :data-part="`sla-summary-level-${group.id}`"
      >
        <h3 class="summary__subheading">
          {{ group.title }}
        </h3>
        <div class="summary__grid">
          <div
            v-for="priority in SLA_PRIORITIES"
            :key="priority"
            class="summary__card"
            :data-priority="priority"
          >
            <h4 class="summary__subheading">
              {{ t(`tickets.priority.${priority}`) }}
            </h4>
            <dl class="summary__facts">
              <div>
                <dt>{{ t('config.sla.targets.take') }}</dt>
                <dd>{{ duration(group.targets[priority].takeMinutes) }}</dd>
              </div>
              <div>
                <dt>{{ t('config.sla.targets.resolve') }}</dt>
                <dd>{{ duration(group.targets[priority].resolveMinutes) }}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.summary {
  display: grid;
  gap: var(--space-4);
  max-width: 56rem;
  min-width: 0;
}

.summary__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.summary__section {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding-block-start: var(--space-4);
  border-top: 1px solid var(--color-line);
}

.summary__heading {
  margin: 0;
  font-size: var(--text-lg);
}

.summary__subheading {
  margin: 0;
  font-size: var(--text-base);
}

.summary__facts {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

.summary__facts > div {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}

.summary__facts dt {
  min-width: 8rem;
  font-weight: 600;
}

.summary__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.summary__holidays {
  margin: 0;
  padding-inline-start: var(--space-4);
}

.summary__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
  gap: var(--space-3);
}

.summary__card {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.summary__level {
  display: grid;
  gap: var(--space-2);
}
</style>
