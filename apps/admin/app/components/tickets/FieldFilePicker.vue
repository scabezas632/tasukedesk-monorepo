<script setup lang="ts">
import type { Attachment } from '@tasuke/sdk';
import { ref, useId, watch } from 'vue';
import { formatBytes } from '../../utils/attachments';
import { fileCountText } from '../../utils/file-custom-field';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiDialog from '../ui/UiDialog.vue';
import UnscannableNotice from './UnscannableNotice.vue';

/**
 * ADR-0143 §8: «Elegir de la conversación». The files the customer sent in PUBLIC messages of the ticket that the field could take (the parent lists them), to choose up to the
 * places the field has left. Never an upload: the agent only moves a file the customer already sent. Confirming hands the chosen ids back, in the order of the list; the parent
 * adds them to the field's list and the API decides again on save.
 */
const props = defineProps<{ open: boolean; field: string; files: readonly Attachment[]; remaining: number }>();
const emit = defineEmits<{ close: []; confirm: [ids: string[]] }>();
const { t, locale } = useI18n();

const id = useId();
const noticeIdOf = (file: Attachment): string | undefined => (file.scanStatus === 'UNSCANNABLE' ? `${id}-unscannable-${file.id}` : undefined);
const chosen = ref<Set<string>>(new Set());
// Each time it opens it starts with nothing chosen: what an earlier opening left is not what the agent sees.
watch(
  () => props.open,
  (open) => {
    if (open) chosen.value = new Set();
  },
);

const toggle = (fileId: string, on: boolean): void => {
  const next = new Set(chosen.value);
  if (on) next.add(fileId);
  else next.delete(fileId);
  chosen.value = next;
};
const confirm = (): void => emit('confirm', props.files.filter((file) => chosen.value.has(file.id)).map((file) => file.id));
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('tickets.customFields.file.pickTitle', { field })"
    @close="emit('close')"
  >
    <p
      v-if="files.length === 0"
      class="picker__none"
      data-part="file-pick-none"
    >
      {{ t('tickets.customFields.file.pickNone') }}
    </p>
    <template v-else>
      <p class="picker__hint">
        {{ t('tickets.customFields.file.pickHint', { files: fileCountText(remaining, t) }) }}
      </p>
      <ul
        class="picker__list"
        :aria-label="t('tickets.customFields.file.list', { field })"
      >
        <li
          v-for="file in files"
          :key="file.id"
        >
          <UiCheckbox
            :model-value="chosen.has(file.id)"
            :label="`${file.filename ?? t('tickets.customFields.file.unnamed')} · ${formatBytes(file.size, locale)}`"
            :disabled="!chosen.has(file.id) && chosen.size >= remaining"
            :describedby="noticeIdOf(file)"
            @update:model-value="(on) => toggle(file.id, on)"
          />
          <UnscannableNotice
            v-if="noticeIdOf(file)"
            :id="noticeIdOf(file)"
            class="picker__notice"
          />
        </li>
      </ul>
    </template>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="file-pick-cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="file-pick-confirm"
        :disabled="chosen.size === 0"
        @click="confirm"
      >
        {{ t('tickets.customFields.file.pickConfirm') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.picker__hint,
.picker__none {
  margin: 0 0 var(--space-2);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.picker__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.picker__notice {
  margin-top: var(--space-1);
}
</style>
