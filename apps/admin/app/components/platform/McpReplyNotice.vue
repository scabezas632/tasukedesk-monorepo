<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0153 §8, S10 (presentational): the third-party notice of replying from an AI assistant, in three sentences: the provider's AI can write replies that reach the
 * customers in the agent's name, Tasuke Desk does not know whether the agent read them, and what the AI reads (internal notes included, if it may) can end up in a reply.
 * With `confirm` it asks (accept or cancel) before replying is turned on; without it, it stays as the standing notice while replying is on.
 */
defineProps<{ provider: string; confirm: boolean; busy: boolean }>();
const emit = defineEmits<{ accept: []; cancel: [] }>();
const { t } = useI18n();
</script>

<template>
  <UiNotice
    tone="warning"
    data-part="mcp-reply-notice"
  >
    <p class="notice__line">
      {{ t('aiAssistants.actions.replyNotice.provider', { provider }) }}
    </p>
    <p class="notice__line">
      {{ t('aiAssistants.actions.replyNotice.unread') }}
    </p>
    <p class="notice__line">
      {{ t('aiAssistants.actions.replyNotice.context') }}
    </p>
    <template
      v-if="confirm"
      #actions
    >
      <UiButton
        data-part="mcp-reply-accept"
        :busy="busy"
        :disabled="busy"
        @click="emit('accept')"
      >
        {{ t('aiAssistants.actions.replyNotice.accept') }}
      </UiButton>
      <UiButton
        variant="secondary"
        data-part="mcp-reply-cancel"
        :disabled="busy"
        @click="emit('cancel')"
      >
        {{ t('aiAssistants.actions.replyNotice.cancel') }}
      </UiButton>
    </template>
  </UiNotice>
</template>

<style scoped>
.notice__line {
  margin: 0 0 var(--space-2);
}
</style>
