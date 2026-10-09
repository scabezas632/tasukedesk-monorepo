<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';

/** Where an internal note is written. It says, next to the field, that the note does not reach the customer. The parent empties it with `clear()` once the note was added. */
const props = defineProps<{ busy: boolean }>();
const emit = defineEmits<{ submit: [body: string] }>();
const { t } = useI18n();

const id = useId();
const body = ref('');
const blank = computed(() => body.value.trim() === '');

/**
 * Set from the moment a note is sent until the attempt is over or the text changes: the text stays on screen while the note is on its way, and the parent only says it is busy a render
 * later, so two Ctrl+Enter in a row would otherwise add the note twice.
 */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false; // the attempt is over; if it worked the parent has emptied the field, if it failed the text is still there to send again
});
watch(body, () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value) return;
  sent.value = true;
  emit('submit', body.value.trim());
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
  }
}

defineExpose({ clear: (): void => void ((body.value = ''), (sent.value = false)) });
</script>

<template>
  <form
    class="composer"
    @submit.prevent="send"
  >
    <span
      class="composer__pin"
      data-part="notice"
    >{{ t('tickets.note.notice') }}</span>
    <div class="composer__head">
      <label
        class="composer__label"
        :for="id"
      >{{ t('tickets.note.label') }}</label>
    </div>
    <textarea
      :id="id"
      v-model="body"
      class="composer__field"
      rows="3"
      maxlength="20000"
      :aria-describedby="`${id}-hint`"
      @keydown="onKey"
    />
    <div class="composer__foot">
      <p
        :id="`${id}-hint`"
        class="composer__hint"
      >
        {{ t('tickets.composer.hint') }}
      </p>
      <UiButton
        type="submit"
        data-part="submit"
        :busy="busy"
        :disabled="blank"
      >
        {{ t('tickets.composer.submit') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.composer {
  position: relative;
  display: grid;
  gap: var(--space-2);
  margin-block-start: var(--space-3); /* the pin sticks out above the card */
  padding: var(--space-4) var(--space-4) var(--space-3);
  background: var(--note-bg);
  color: var(--note-ink);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

/* Written as it will be read: pinned by the amber strip that says it stays inside. */
.composer__pin {
  position: absolute;
  inset-block-start: -0.75rem;
  inset-inline-start: var(--space-4);
  padding: 0.1875rem 0.9375rem;
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--note-ink);
  background: var(--note-tape);
  clip-path: polygon(0 0, 100% 0, calc(100% - 0.3125rem) 50%, 100% 100%, 0 100%, 0.3125rem 50%);
}

.composer__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
}

.composer__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.composer__field {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  resize: vertical;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.composer__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.composer__hint {
  font-size: var(--text-xs);
  color: var(--note-text);
}
</style>
