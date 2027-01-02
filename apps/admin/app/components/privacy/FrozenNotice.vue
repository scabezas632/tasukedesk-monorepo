<script setup lang="ts">
import { formatDate } from '../../utils/format';
import type { FrozenMark } from '../../utils/frozen-data';
import UiNotice from '../ui/UiNotice.vue';

/** ADR-0191 §5: that the data of a ticket, of an escalation or of a contact are frozen, and since when; to the privacy officer, why they read them. Nothing for any other. */
defineProps<{ mark: FrozenMark; of: 'ticket' | 'escalation' | 'contact'; flush?: boolean }>();
const { t, locale } = useI18n();
</script>

<template>
  <UiNotice
    v-if="mark.frozenAt"
    tone="fact"
    :flush="flush"
    data-part="frozen"
  >
    {{ t(`tickets.frozen.${mark.contentWithheld ? 'notice' : 'officer'}.${of}`, { date: formatDate(mark.frozenAt, locale) }) }}
  </UiNotice>
</template>
