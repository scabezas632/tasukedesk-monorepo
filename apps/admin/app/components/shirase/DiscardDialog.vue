<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinAlertsSummary } from '@tasuke/sdk';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0173 §6: before discarding a draft, what is left of it, and that the alerts that are active create no other until they recover. `known` is how many alerts it had when this was
 * asked: one that comes meanwhile would go with it, and in the draft of a person it changes nothing else. `refusal` is why it was not discarded.
 */
const props = defineProps<{ open: boolean; alerts: Pick<BulletinAlertsSummary, 'total' | 'active'> | null; known: number; busy: boolean; refusal: string | undefined }>();
defineEmits<{ discard: []; close: [] }>();
const { t, te } = useI18n();
const active = computed(() => props.alerts?.active ?? 0);
const joined = computed(() => (props.alerts?.total ?? 0) > props.known);
const why = computed(() => {
  if (props.refusal === undefined) return undefined;
  return t(props.refusal === 'CONCURRENT_MODIFICATION' ? 'shirase.bulletins.discard.changed' : problemMessageKey(props.refusal, (key) => te(key)));
});
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('shirase.bulletins.discard.title')"
    :submit-label="t('shirase.bulletins.discard.confirm')"
    :busy="busy"
    @submit="$emit('discard')"
    @close="$emit('close')"
  >
    <p>{{ t('shirase.bulletins.discard.text') }}</p>
    <p v-if="active > 0">
      {{ t('shirase.bulletins.discard.silences', active) }}
    </p>
    <UiNotice
      v-if="joined"
      tone="warning"
      data-part="joined"
    >
      {{ t('shirase.bulletins.discard.joined') }}
    </UiNotice>
    <UiNotice
      v-if="why"
      tone="error"
      data-part="refusal"
    >
      {{ why }}
    </UiNotice>
  </ConfigDialog>
</template>
