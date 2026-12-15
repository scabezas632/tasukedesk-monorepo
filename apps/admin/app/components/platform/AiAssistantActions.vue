<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import McpReplyNotice from './McpReplyNotice.vue';
import { aiAssistantText } from '../../utils/ai-assistants';
import { canReplyFrom, replyOf } from '../../utils/mcp-actions';

/**
 * ADR-0153 §5, §8 (presentational): the actions an enabled assistant may take, a block apart from the content it may read: today, replying to the customers in the
 * agent's name, off until the organization's administrator turns it on. Checking it opens the third-party notice and only «Aceptar y habilitar» emits `change(true)`;
 * unchecking emits `change(false)` at once. While it is on the notice stays. Slackbot has no such block (§6). `permissions` is what is saved; the page owns the call.
 */
const props = defineProps<{ client: string; permissions: { reply?: boolean }; busy: boolean }>();
const emit = defineEmits<{ change: [value: boolean] }>();
const { t, te } = useI18n();

const hintId = `${useId()}-hint`;
const saved = computed(() => replyOf(props.permissions));
const provider = computed(() => aiAssistantText(t, te, props.client, 'provider'));
/** The notice is open and nothing is saved until it is accepted. */
const pending = ref(false);
/** Redraws the box after a choice, so it shows what is saved, not the click. */
const redraw = ref(0);

// A saved change closes the notice of the choice that was waiting.
watch(saved, () => {
  pending.value = false;
});

function choose(value: boolean): void {
  redraw.value += 1;
  if (value) pending.value = !saved.value;
  else if (pending.value) pending.value = false;
  else emit('change', false);
}
</script>

<template>
  <section
    v-if="canReplyFrom(client)"
    class="actions"
    aria-labelledby="assistant-actions-title"
    data-part="assistant-actions"
  >
    <h3
      id="assistant-actions-title"
      class="actions__title"
    >
      {{ t('aiAssistants.actions.title') }}
    </h3>
    <div
      class="actions__reply"
      role="group"
      :aria-describedby="hintId"
      data-part="assistant-action"
    >
      <UiCheckbox
        :key="`reply-${redraw}`"
        data-part="assistant-action-reply"
        :label="t('aiAssistants.actions.reply')"
        :model-value="saved || pending"
        :disabled="busy"
        @update:model-value="choose"
      />
      <p
        :id="hintId"
        class="actions__hint"
      >
        {{ t('aiAssistants.actions.replyHint') }}
      </p>
    </div>
    <McpReplyNotice
      v-if="pending || saved"
      :provider="provider"
      :confirm="pending"
      :busy="busy"
      @accept="emit('change', true)"
      @cancel="pending = false"
    />
  </section>
</template>

<style scoped>
.actions {
  display: grid;
  gap: var(--space-3);
  width: 100%;
}

.actions__title {
  margin: 0;
  font-size: var(--text-md);
}

.actions__reply {
  display: grid;
  gap: var(--space-1);
}

.actions__hint {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
