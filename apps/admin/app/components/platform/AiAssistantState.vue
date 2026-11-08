<script setup lang="ts">
import { computed } from 'vue';
import type { McpClientStanding } from '@tasuke/sdk';
import UiStateTag from '../ui/UiStateTag.vue';
import type { ConfigState } from '../ui/UiStateTag.vue';
import { aiAssistantDisplayState } from '../../utils/ai-assistants';
import type { AiAssistantDisplayState } from '../../utils/ai-assistants';

/**
 * Where an AI assistant stands, in words and with a mark (the Word-And-Mark State Rule): «Habilitado» green with a dot, «Deshabilitado» neutral with a hollow
 * dot, «No disponible» with a dashed edge and, under it, why («Conecta Slack primero»). Enabled while Slack is gone stays green, and says so in its word.
 */
const props = defineProps<{ standing: McpClientStanding }>();
const { t, te } = useI18n();

const TAG: Readonly<Record<AiAssistantDisplayState, ConfigState>> = { enabled: 'on', enabledDisconnected: 'on', disabled: 'off', unavailable: 'unavailable' };
const state = computed(() => aiAssistantDisplayState(props.standing));
/** Enabled while what it needs is gone says which: Slack disconnected, or (ADR-0077 §5) the signing secret of its app missing. */
const word = computed(() => (state.value === 'enabledDisconnected' && props.standing.unavailableReason === 'SLACK_SIGNING_SECRET_MISSING' ? 'enabledSigningSecretMissing' : state.value));
const reason = computed(() => {
  const code = props.standing.unavailableReason;
  const key = `aiAssistants.reason.${code ?? ''}`;
  return state.value === 'unavailable' && code !== null && te(key) ? t(key) : undefined;
});
</script>

<template>
  <span
    class="assistant-state"
    data-part="assistant-state"
    :data-state="state"
  >
    <UiStateTag
      :state="TAG[state]"
      :label="t(`aiAssistants.state.${word}`)"
    />
    <span
      v-if="reason"
      class="assistant-state__reason"
      data-part="assistant-reason"
    >{{ reason }}</span>
  </span>
</template>

<style scoped>
.assistant-state {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
}

.assistant-state__reason {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
