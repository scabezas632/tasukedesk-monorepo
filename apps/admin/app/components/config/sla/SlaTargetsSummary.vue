<script setup lang="ts">
import { SLA_PRIORITIES } from '../../../utils/sla';
import type { SlaPriority, SlaTargets } from '../../../utils/sla';

/** The targets of an SLA policy in words (ADR-0060 §2): the customer's per priority and the escalation levels', with nothing to change. A product that does not measure the first response (ADR-0135 §1) shows none of its targets as in force, and says so once. */
const props = withDefaults(defineProps<{ targets: SlaTargets; measureFirstResponse?: boolean }>(), { measureFirstResponse: true });
const { t } = useI18n();

/** A target in business minutes, in words: «1 h 30 min», «2 h», «45 min». */
function duration(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return t('config.sla.summary.minutes', { minutes });
  return minutes === 0 ? t('config.sla.summary.hours', { hours }) : t('config.sla.summary.hoursMinutes', { hours, minutes });
}
const customerRows = (priority: SlaPriority) => [
  ...(props.measureFirstResponse ? [{ key: 'firstResponse', value: props.targets.customerTargets[priority].firstResponseMinutes }] : []),
  { key: 'resolution', value: props.targets.customerTargets[priority].resolutionMinutes },
];
const levelGroups = () => [
  { id: 'default', title: t('config.sla.levels.default'), targets: props.targets.defaultLevelTargets },
  ...props.targets.levelTargets.map((row) => ({ id: String(row.level), title: t('config.sla.levels.levelOf', { level: row.level }), targets: row.targets })),
];
</script>

<template>
  <div class="summary">
    <section
      class="summary__section"
      data-part="sla-summary-customer"
    >
      <h4 class="summary__heading">
        {{ t('config.sla.targets.title') }}
      </h4>
      <p
        v-if="!measureFirstResponse"
        class="summary__note"
        data-part="sla-summary-not-measured"
      >
        {{ t('config.sla.targets.notMeasured') }}
      </p>
      <div class="summary__grid">
        <div
          v-for="priority in SLA_PRIORITIES"
          :key="priority"
          class="summary__card"
          :data-priority="priority"
        >
          <h5 class="summary__subheading">
            {{ t(`tickets.priority.${priority}`) }}
          </h5>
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
      <h4 class="summary__heading">
        {{ t('config.sla.levels.title') }}
      </h4>
      <div
        v-for="group in levelGroups()"
        :key="group.id"
        class="summary__level"
        :data-part="`sla-summary-level-${group.id}`"
      >
        <h5 class="summary__subheading">
          {{ group.title }}
        </h5>
        <div class="summary__grid">
          <div
            v-for="priority in SLA_PRIORITIES"
            :key="priority"
            class="summary__card"
            :data-priority="priority"
          >
            <h6 class="summary__subheading">
              {{ t(`tickets.priority.${priority}`) }}
            </h6>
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
  </div>
</template>

<style scoped>
.summary {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.summary__section {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.summary__heading {
  margin: 0;
  font-size: var(--text-base);
}

.summary__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.summary__subheading {
  margin: 0;
  font-size: var(--text-sm);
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
