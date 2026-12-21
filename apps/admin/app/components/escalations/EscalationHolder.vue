<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { AgentMe, EscalationSummary } from '@tasuke/sdk';
import { listAvatarOf } from '../../utils/agent-avatar';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { EscalationMoves } from '../../utils/escalation-moves';
import { escalationCapabilities, isAssignedEscalation } from '../../utils/escalations';
import { agentMark } from '../../utils/select-marks';
import QueuePerson from '../queue/QueuePerson.vue';
import QueueTake from '../queue/QueueTake.vue';
import UiAgentMark from '../ui/UiAgentMark.vue';

/**
 * Who holds an escalation (ADR-0161 §2), in its row and on its card: their mark and name, with «Sin tomar» under someone it is assigned to who has not taken it yet (ADR-0130 §6). One nobody holds is taken
 * with one press by an agent of its team (`me`, in a team's queue only), and just reads «Sin tomar» for anybody else. It is taken in place, so the focus that was on «Tomar» goes on to the number of the row.
 */
const props = defineProps<{ item: EscalationSummary; number: string; lookup: Lookup; me?: AgentMe | undefined; moves?: EscalationMoves | undefined }>();
const { t } = useI18n();

const name = computed(() => cellText(props.item.takerId, props.lookup.agentName(props.item.takerId)));
const mark = computed(() => {
  const { takerId } = props.item;
  if (takerId === null) return undefined;
  const agent = props.lookup.agent(takerId);
  const person = agentMark(agent?.displayName ?? name.value, { src: agent === undefined ? undefined : listAvatarOf(agent), agentId: takerId });
  return person.kind === 'initials' ? person : undefined;
});
const takeable = computed(() => props.item.takerId === null && props.moves !== undefined && props.me !== undefined && escalationCapabilities(props.me, props.item).take);
const busy = computed(() => props.moves?.state.moving[props.item.id] !== undefined);

const root = useTemplateRef<HTMLElement>('root');
const take = useTemplateRef<{ $el: HTMLElement }>('take');
watch(takeable, (now) => {
  if (now || take.value === null || document.activeElement !== take.value.$el) return;
  void nextTick(() => root.value?.closest('[data-escalation-id]')?.querySelector<HTMLElement>('[data-part="number"]')?.focus());
});
</script>

<template>
  <span
    ref="root"
    class="holder"
  >
    <QueueTake
      v-if="takeable"
      ref="take"
      icon="check"
      :word="t('escalations.row.take')"
      :aria-label="t('escalations.row.takeOf', { number })"
      :busy="busy"
      @take="moves?.move(item, 'IN_PROGRESS')"
    />
    <span
      v-else-if="item.takerId === null"
      class="holder__nobody"
      :title="t('escalations.row.notTaken')"
    >
      <UiAgentMark
        class="holder__ring"
        size="row"
      />
      <span
        class="holder__word"
        data-part="holder"
      >{{ t('escalations.row.notTaken') }}</span>
    </span>
    <QueuePerson
      v-else
      part="holder"
      :title="name"
      :name="name"
      :mark="mark"
      :under="isAssignedEscalation(item) ? t('escalations.row.notTaken') : undefined"
    />
  </span>
</template>

<style scoped>
.holder {
  display: flex;
  min-width: 0;
}

.holder__nobody {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

/* The words say it; the empty ring of nobody is for a column with room for a mark alone (`EscalationTable`). */
.holder__ring {
  display: none;
}
</style>
