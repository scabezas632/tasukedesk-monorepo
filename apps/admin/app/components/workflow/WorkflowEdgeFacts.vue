<script setup lang="ts">
import { computed } from 'vue';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { Edge } from '../../utils/workflow-editor';

/** What a step asks of whoever takes it, in words: the conditions of the edge and its validators. An edge with none says so, because "nothing" is also an answer. */
const props = defineProps<{ edge: Edge; lookup: Lookup }>();
const { t } = useI18n();

const facts = computed(() => {
  const list: Array<{ part: string; text: string }> = [];
  if (props.edge.minimumRole !== null) list.push({ part: 'role', text: t('config.workflow.facts.role', { role: t(`config.roles.${props.edge.minimumRole}`) }) });
  if (props.edge.assigneeOnly) list.push({ part: 'assignee', text: t('config.workflow.facts.assigneeOnly') });
  if (props.edge.teamIds.length > 0) list.push({ part: 'teams', text: t('config.workflow.facts.teams', { teams: props.edge.teamIds.map((id) => cellText(id, props.lookup.teamName(id))).sort((a, b) => a.localeCompare(b)).join(', ') }) });
  for (const validator of props.edge.validators) list.push({ part: 'validator', text: t(`config.workflow.facts.${validator}`) });
  return list.length === 0 ? [{ part: 'open', text: t('config.workflow.facts.open') }] : list;
});
</script>

<template>
  <ul class="facts">
    <li
      v-for="(fact, index) in facts"
      :key="`${fact.part}-${index}`"
      :data-part="fact.part"
    >
      {{ fact.text }}
    </li>
  </ul>
</template>

<style scoped>
.facts {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}
</style>
