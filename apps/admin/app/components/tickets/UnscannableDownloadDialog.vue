<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * ADR-0195 §1: the question before a file the antivirus could not look into is downloaded. It names the file and says why nobody checked it. Closing it any way but
 * «Descargar de todos modos» downloads nothing. Every place of the panel that downloads such a file asks with this one.
 */
defineProps<{ open: boolean; name: string }>();
const emit = defineEmits<{ close: []; download: [] }>();
const { t } = useI18n();
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('tickets.attachments.unscannableDownload.title')"
    @close="emit('close')"
  >
    <p
      class="ask"
      data-part="unscannable-question"
    >
      {{ t('tickets.attachments.unscannableDownload.text', { name }) }}
    </p>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="unscannable-cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="unscannable-download"
        @click="emit('download')"
      >
        {{ t('tickets.attachments.unscannableDownload.go') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ask {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
