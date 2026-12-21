<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationMoves } from '../../utils/escalation-moves';
import type { AskedActionKind } from '../../utils/escalations';
import EscalationActionDialog from './EscalationActionDialog.vue';

/** The dialog of the detail, for a step of a row or a card that asks for words: the question, the answer, the resolution or the reason (ADR-0129 §5). Cancelled, nothing is asked of the API. */
const props = defineProps<{ moves: EscalationMoves }>();
const kind = computed<AskedActionKind | undefined>(() => {
  const asked = props.moves.state.asking?.move.kind;
  return asked === undefined || asked === 'take' || asked === 'release' ? undefined : asked;
});
</script>

<template>
  <EscalationActionDialog
    :kind="kind"
    @submit="(action) => void moves.submit('text' in action ? action.text : '')"
    @close="moves.cancel()"
  />
</template>
