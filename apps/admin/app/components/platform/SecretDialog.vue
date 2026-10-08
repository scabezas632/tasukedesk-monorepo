<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * Shows the secret of a new API key, the only time it exists in readable form. It is a field to select and a Copy button; the dialog is left with its button, and Escape or the X only leave
 * it once the secret was copied, so a stray key press cannot lose it. The parent owns the secret and drops it on `done`; nothing here keeps it.
 */
const props = defineProps<{ open: boolean; label: string; secret: string | undefined }>();
const emit = defineEmits<{ done: [] }>();
const { t } = useI18n();

const copied = ref(false);
const copyFailed = ref(false);
const warned = ref(false);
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
    <p data-part="warning">
      {{ t('platform.keys.secret.warning') }}
    </p>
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
    <p
      v-if="warned && !copied"
      class="secret__warned"
      role="alert"
      data-part="not-copied"
    >
      {{ t('platform.keys.secret.warning') }}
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
  flex: 1 1 14rem;
  min-width: 0;
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.secret__warned {
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
