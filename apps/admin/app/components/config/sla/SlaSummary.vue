<script setup lang="ts">
import { computed } from 'vue';
import type { ProductSla, Team } from '@tasuke/sdk';
import { teamRows } from '../../../utils/product-config';
import { WEEKDAYS } from '../../../utils/sla';

/**
 * The «General» tab of the SLA of a product as a member who does not administer it reads it (ADR-0038): whether it is measured, the pause while on hold, whether the first response is measured (ADR-0135 §1), which escalated teams measure the time to take (ADR-0136 §1) and the calendar,
 * with no field to change and nothing to save. The targets belong to the policies (ADR-0060 §2), read in their own tab. The product administrator edits it in SlaPanel.
 */
const props = withDefaults(defineProps<{ settings: ProductSla; teams?: readonly Team[] }>(), { teams: () => [] });
const { t } = useI18n();

/** The escalated teams (level 2 or higher) in the order of every list of teams, and which of them do not measure the time to take. */
const escalatedTeams = computed(() => teamRows(props.teams.filter((team) => !team.helpDesk && team.level >= 2)));
const unmeasuredNames = computed(() => escalatedTeams.value.filter((team) => props.settings.unmeasuredTakeTeamIds.includes(team.id)).map((team) => team.name));

const onOff = (value: boolean): string => t(value ? 'config.sla.summary.on' : 'config.sla.summary.off');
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
      <div data-part="sla-summary-measure-first-response">
        <dt>{{ t('config.sla.measureFirstResponse') }}</dt>
        <dd>{{ onOff(settings.measureFirstResponse) }}</dd>
      </div>
    </dl>
    <p class="summary__note">
      {{ t('config.sla.pauseOnHoldHint') }}
    </p>
    <p class="summary__note">
      {{ t('config.sla.measureFirstResponseHint') }}
    </p>
    <p
      v-if="!settings.measureFirstResponse"
      class="summary__note"
      data-part="sla-summary-not-measured"
    >
      {{ t('config.sla.targets.notMeasured') }}
    </p>

    <section
      v-if="escalatedTeams.length > 0"
      class="summary__section"
      data-part="sla-summary-take-teams"
    >
      <h2 class="summary__heading">
        {{ t('config.sla.takeTeams.title') }}
      </h2>
      <dl class="summary__facts">
        <div
          v-for="team in escalatedTeams"
          :key="team.id"
          :data-part="`sla-summary-take-team-${team.id}`"
        >
          <dt>{{ `${t('config.sla.takeTeams.measure')} · ${team.name}` }}</dt>
          <dd>{{ onOff(!settings.unmeasuredTakeTeamIds.includes(team.id)) }}</dd>
        </div>
      </dl>
      <p class="summary__note">
        {{ t('config.sla.takeTeams.hint') }}
      </p>
      <p
        v-if="unmeasuredNames.length > 0"
        class="summary__note"
        data-part="sla-summary-take-teams-not-measured"
      >
        {{ t('config.sla.takeTeams.notMeasured', { teams: unmeasuredNames.join(', ') }) }}
      </p>
    </section>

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

    <p
      class="summary__note"
      data-part="sla-targets-moved"
    >
      {{ t('config.sla.general.targetsMoved') }}
    </p>
  </section>
</template>

<style scoped>
.summary {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.summary__note {
  max-width: 70ch;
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
</style>
