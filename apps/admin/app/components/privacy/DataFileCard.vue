<script setup lang="ts">
import { computed } from 'vue';
import { formatBytes } from '../../utils/attachments';
import { formatDateTime } from '../../utils/format';
import { countsWords, dataFileUrl, whoWords } from '../../utils/privacy-requests';
import type { DataFile } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0191 §3: the file with the data of the person, from the moment it is asked for until it is deleted; of a closed request, the proof that there was one. The officer hands it
 * over, so what nobody checked in it is said beside the way to take it. `ready`: nothing is missing to ask for it again.
 */
const props = defineProps<{ id: string; file: DataFile; ready: boolean; closed: boolean }>();
const emit = defineEmits<{ prepare: [] }>();
const { t, locale } = useI18n();

const state = computed(() => props.file.state);
const carries = computed(() => {
  const { counts, size } = props.file;
  return counts === null || size === null ? undefined : t('privacy.file.carries', { counts: countsWords(counts, t), size: formatBytes(size, locale.value) });
});
</script>

<template>
  <ConfigCard
    :title="t('privacy.file.title')"
    :purpose="t(closed ? 'privacy.file.closedPurpose' : 'privacy.file.purpose')"
    data-part="file"
    :data-state="state"
  >
    <div
      class="words"
      role="status"
    >
      <p
        v-if="state === 'PREPARING'"
        class="cfg-strong"
      >
        {{ t('privacy.file.preparing') }}
      </p>
      <UiNotice
        v-else-if="state === 'FAILED'"
        tone="error"
        silent
      >
        {{ t('privacy.file.failed') }}
      </UiNotice>
      <template v-else>
        <p class="cfg-strong">
          <template v-if="state === 'READY'">
            {{ t('privacy.file.ready', { date: formatDateTime(file.endedAt!, locale), until: formatDateTime(file.expiresAt!, locale) }) }}
          </template>
          <template v-else>
            {{ closed ? t('privacy.file.proof', { who: whoWords(file.askedBy, t), date: formatDateTime(file.askedAt, locale) }) : t('privacy.file.deleted') }}
          </template>
        </p>
        <p v-if="carries">
          {{ carries }} {{ t('privacy.file.withheld', { count: file.counts!.withheld }, file.counts!.withheld) }}
        </p>
        <p>{{ t('privacy.file.downloads', { count: file.downloads }, file.downloads) }}</p>
      </template>
    </div>
    <UiNotice
      v-if="state === 'READY' && !closed"
      tone="warning"
      silent
      :title="t('privacy.file.checkTitle')"
      data-part="check-file"
    >
      {{ t('privacy.file.check') }}
    </UiNotice>
    <div
      v-if="!closed && state !== 'PREPARING'"
      class="cfg-card__foot"
    >
      <UiButton
        v-if="state === 'READY'"
        :variant="file.downloads === 0 ? 'action' : 'secondary'"
        :href="dataFileUrl(id)"
        download
        data-part="download-file"
      >
        {{ t('privacy.file.download') }}
      </UiButton>
      <UiButton
        :variant="state === 'READY' ? 'secondary' : 'action'"
        data-part="prepare-again"
        :disabled="!ready"
        @click="emit('prepare')"
      >
        {{ t('privacy.file.again') }}
      </UiButton>
    </div>
  </ConfigCard>
</template>

<style scoped>
.words {
  display: grid;
  gap: var(--space-1);
}

p {
  margin: 0;
}
</style>
