<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/** The question before changes that were not saved are lost. Closing it any way but «Descartar cambios» stays, with everything as it was typed. */
defineProps<{ open: boolean }>();
const emit = defineEmits<{ stay: []; leave: [] }>();
const { t } = useI18n();
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('config.unsavedChanges.title')"
    @close="emit('stay')"
  >
    <p data-part="unsaved-changes">
      {{ t('config.unsavedChanges.text') }}
    </p>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="keep-editing"
        @click="emit('stay')"
      >
        {{ t('config.unsavedChanges.stay') }}
      </UiButton>
      <UiButton
        data-part="discard-changes"
        @click="emit('leave')"
      >
        {{ t('config.unsavedChanges.leave') }}
      </UiButton>
    </template>
  </UiDialog>
</template>
