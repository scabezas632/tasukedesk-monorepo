<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * Shows the secret of a new API key, the only time it exists in readable form. It is a field to select and a Copy button; the dialog is left with its button, and Escape or the X only leave
 * it once the secret was copied, so a stray key press cannot lose it. The warning is there from the start, in one place; a try to leave without copying adds why the dialog stayed, and announces it.
 * The parent owns the secret and drops it on `done`; nothing here keeps it.
 */
const props = defineProps<{ open: boolean; label: string; secret: string | undefined }>();
const emit = defineEmits<{ done: [] }>();
const { t } = useI18n();

const copied = ref(false);
const copyFailed = ref(false);
const warned = ref(false);
const notCopied = computed(() => warned.value && !copied.value);
const done = useTemplateRef<{ $el: HTMLButtonElement }>('doneButton');

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    copied.value = false;
    copyFailed.value = false;
    warned.value = false;
  },
);

async function copy(): Promise<void> {
  if (props.secret === undefined) return;
  try {
    await navigator.clipboard.writeText(props.secret);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copyFailed.value = true;
    copied.value = false;
  }
}

async function tryClose(): Promise<void> {
  if (copied.value) return void emit('done');
  warned.value = true;
  await nextTick();
  done.value?.$el.focus();
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('platform.keys.secret.title')"
    @close="tryClose"
  >
    <UiNotice
      v-if="notCopied"
      tone="warning"
      :title="t('platform.keys.secret.notCopied')"
      role="alert"
      data-part="not-copied"
    >
      {{ t('platform.keys.secret.warning') }}
    </UiNotice>
    <UiNotice
      v-else
      tone="warning"
      silent
      data-part="warning"
    >
      {{ t('platform.keys.secret.warning') }}
    </UiNotice>
    <div class="secret">
      <input
        class="secret__field"
        type="text"
        readonly
        autocomplete="off"
        spellcheck="false"
        :aria-label="t('platform.keys.secret.label', { label })"
        :value="secret ?? ''"
        @focus="($event.target as HTMLInputElement).select()"
      >
      <UiButton
        variant="secondary"
        data-part="copy"
        @click="copy"
      >
        {{ t('platform.keys.secret.copy') }}
      </UiButton>
    </div>
    <p
      v-if="copied"
      role="status"
      data-part="copied"
    >
      {{ t('platform.keys.secret.copied') }}
    </p>
    <p
      v-if="copyFailed"
      role="alert"
      data-part="copy-failed"
    >
      {{ t('platform.keys.secret.copyFailed') }}
    </p>
    <template #footer>
      <UiButton
        ref="doneButton"
        data-part="done"
        @click="emit('done')"
      >
        {{ t('platform.keys.secret.done') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.secret {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-block: var(--space-3);
}

.secret__field {
  flex: 1 1 100%;
  min-width: 0;
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}
</style>
