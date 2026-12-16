<script setup lang="ts">
import { computed } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { actionPartOf } from '../../utils/mcp-actions';
import type { McpAction } from '../../utils/mcp-actions';

/**
 * ADR-0153 §8, S10 and ADR-0156 §12 (presentational): the third-party notice of one action an AI assistant may take: the provider's AI can do it in the agent's name, Tasuke
 * Desk does not know whether the agent reviewed it, and what the AI reads can lead it to do what nobody asked. Editing the tickets adds a fourth line (resolving a ticket can
 * send the satisfaction survey and the notices of the product's rules). With `confirm` it asks (accept or cancel) before the action is turned on; without it, it stays as
 * the standing notice while the action is on. Its copy is `aiAssistants.actions.<notice>`, the notice of replying being `replyNotice`.
 */
const props = defineProps<{ action: McpAction; provider: string; confirm: boolean; busy: boolean }>();
const emit = defineEmits<{ accept: []; cancel: [] }>();
const { t, te } = useI18n();

const base = computed(() => `aiAssistants.actions.${props.action}Notice`);
const part = computed(() => actionPartOf(props.action));
/** The fourth line exists only where the copy has it (editing the tickets). */
const extra = computed(() => (te(`${base.value}.extra`) ? t(`${base.value}.extra`) : undefined));
</script>

<template>
  <UiNotice
    tone="warning"
    :data-part="`mcp-${part}-notice`"
  >
    <p class="notice__line">
      {{ t(`${base}.provider`, { provider }) }}
    </p>
    <p class="notice__line">
      {{ t(`${base}.unread`) }}
    </p>
    <p class="notice__line">
      {{ t(`${base}.context`) }}
    </p>
    <p
      v-if="extra"
      class="notice__line"
    >
      {{ extra }}
    </p>
    <template
      v-if="confirm"
      #actions
    >
      <UiButton
        :data-part="`mcp-${part}-accept`"
        :busy="busy"
        :disabled="busy"
        @click="emit('accept')"
      >
        {{ t(`${base}.accept`) }}
      </UiButton>
      <UiButton
        variant="secondary"
        :data-part="`mcp-${part}-cancel`"
        :disabled="busy"
        @click="emit('cancel')"
      >
        {{ t(`${base}.cancel`) }}
      </UiButton>
    </template>
  </UiNotice>
</template>

<style scoped>
.notice__line {
  margin: 0 0 var(--space-2);
}
</style>
