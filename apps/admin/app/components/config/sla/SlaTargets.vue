<script setup lang="ts">
import { computed } from 'vue';
import { SLA_PRIORITIES } from '../../../utils/sla';
import type { DurationInput, SlaErrors, SlaPriority } from '../../../utils/sla';
import SlaDuration from './SlaDuration.vue';

/**
 * The targets of every priority, one group per priority with its two targets: the customer's (first response, resolution, ADR-0058 §1) or an escalation level's (take,
 * resolve, §6). `firstResponseDisabled` (ADR-0135 §1): the product does not measure the first response, so those fields keep their values, disabled. `path` is where the form's errors of these targets live (`customerTargets`, `levelTargets.0`); `scope` names the level when there is more than one grid.
 */
const props = defineProps<{ kind: 'customer' | 'level'; targets: Readonly<Record<SlaPriority, Readonly<Record<string, DurationInput>>>>; errors: SlaErrors; path: string; scope?: string | undefined; firstResponseDisabled?: boolean }>();
const emit = defineEmits<{ change: [priority: SlaPriority, target: string, value: DurationInput] }>();
const { t } = useI18n();

const kinds = computed(() => (props.kind === 'customer' ? (['firstResponse', 'resolution'] as const) : (['take', 'resolve'] as const)));
const name = (target: string, priority: SlaPriority): string => {
  const values = { target: t(`config.sla.targets.${target}`), priority: t(`tickets.priority.${priority}`) };
  return props.scope === undefined ? t('config.sla.targets.targetOf', values) : t('config.sla.targets.targetIn', { ...values, scope: props.scope });
};
const errorOf = (priority: SlaPriority, target: string): string | undefined => {
  const key = props.errors[`${props.path}.${priority}.${target}`];
  return key === undefined ? undefined : t(key);
};
</script>

<template>
  <div class="targets">
    <fieldset
      v-for="priority in SLA_PRIORITIES"
      :key="priority"
      class="targets__priority"
      :data-priority="priority"
    >
      <legend class="targets__legend">
        {{ t(`tickets.priority.${priority}`) }}
      </legend>
      <SlaDuration
        v-for="target in kinds"
        :key="target"
        :name="name(target, priority)"
        :title="t(`config.sla.targets.${target}`)"
        :model-value="targets[priority][target] ?? { hours: '', minutes: '' }"
        :error="errorOf(priority, target)"
        :disabled="firstResponseDisabled === true && target === 'firstResponse'"
        @update:model-value="emit('change', priority, target, $event)"
      />
    </fieldset>
  </div>
</template>

<style scoped>
.targets {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
  gap: var(--space-3);
}

.targets__priority {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.targets__legend {
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
}
</style>
