<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * Shows the secret of a new API key, the only time it exists in readable form. It is a field to select and a Copy button; the dialog is left with its button, and Escape or the X only leave
 * it once the secret was copied, so a stray key press cannot lose it. The warning is there from the start, in one place; a try to leave without copying adds why the dialog stayed, and announces it.
 * The default slot holds what the caller adds about the new secret, under the field; words with a `heading` show it above the field.
 * `words` is the i18n namespace of its words (title, warning, notCopied, label, copy, copied, copyFailed, done): the API key's by default, a personal access token's when passed. The parent owns the secret and drops it on `done`; nothing here keeps it.
 */
const props = withDefaults(defineProps<{ open: boolean; label: string; secret: string | undefined; words?: string }>(), { words: 'platform.keys.secret' });
const emit = defineEmits<{ done: [] }>();
const { t, te } = useI18n();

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
    :title="t(`${props.words}.title`)"
    @close="tryClose"
  >
    <UiNotice
      v-if="notCopied"
      tone="warning"
      :title="t(`${props.words}.notCopied`)"
      role="alert"
      data-part="not-copied"
    >
      {{ t(`${props.words}.warning`) }}
    </UiNotice>
    <UiNotice
      v-else
      tone="warning"
      silent
      data-part="warning"
    >
      {{ t(`${props.words}.warning`) }}
    </UiNotice>
    <p
      v-if="te(`${props.words}.heading`)"
      class="secret__heading"
      aria-hidden="true"
      data-part="heading"
    >
      {{ t(`${props.words}.heading`) }}
    </p>
    <div class="secret">
      <input
        class="secret__field"
        type="text"
        readonly
        autocomplete="off"
        spellcheck="false"
        :aria-label="t(`${props.words}.label`, { label })"
        :value="secret ?? ''"
        @focus="($event.target as HTMLInputElement).select()"
      >
      <UiButton
        variant="secondary"
        data-part="copy"
        @click="copy"
      >
        {{ t(`${props.words}.copy`) }}
      </UiButton>
    </div>
    <p
      v-if="copied"
      role="status"
      data-part="copied"
    >
      {{ t(`${props.words}.copied`) }}
    </p>
    <p
      v-if="copyFailed"
      role="alert"
      data-part="copy-failed"
    >
      {{ t(`${props.words}.copyFailed`) }}
    </p>
    <slot />
    <template #footer>
      <UiButton
        ref="doneButton"
        data-part="done"
        @click="emit('done')"
      >
        {{ t(`${props.words}.done`) }}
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

.secret__heading {
  margin-block: var(--space-3) calc(-1 * var(--space-2));
  font-size: var(--text-sm);
  font-weight: 600;
}

.secret__heading + .secret {
  margin-block-start: 0;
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
