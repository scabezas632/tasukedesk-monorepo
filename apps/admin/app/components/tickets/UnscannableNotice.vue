<script setup lang="ts">
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0193 §4: a file the antivirus could not look into (a password, its own limits) goes through, and its reader is told next to its name, before they open it. The
 * link or the button that opens it points here with `aria-describedby`: whoever uses this gives it its `id`.
 */
const { t } = useI18n();
</script>

<template>
  <UiNotice
    tone="warning"
    compact
    silent
    :title="t('tickets.attachments.scan.UNSCANNABLE')"
    data-part="attachment-unscannable"
  >
    {{ t('tickets.attachments.unscannable') }}
  </UiNotice>
</template>
