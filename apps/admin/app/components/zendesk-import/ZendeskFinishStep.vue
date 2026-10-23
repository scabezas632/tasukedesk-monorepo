<script setup lang="ts">
import { ref } from 'vue';
import { formatDateTime } from '../../utils/format';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * ADR-0079 §7, «Terminar migración» (presentational): finishing deletes the Zendesk token and leaves the mapping and the runs as read-only history, so it is asked first; it
 * cannot happen while a run is active. Once finished (`finishedAt`), the step is that summary and offers nothing.
 */
withDefaults(defineProps<{ finishedAt: string | null; canFinish: boolean; brandCount: number; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ finish: [] }>();
const { t, locale } = useI18n();

const confirming = ref(false);
function confirm(): void {
  confirming.value = false;
  emit('finish');
}
</script>

<template>
  <ConfigCard
    :title="finishedAt === null ? t('zendeskImport.finish.title') : t('zendeskImport.finish.done.title')"
    :purpose="finishedAt === null ? t('zendeskImport.finish.purpose') : t('zendeskImport.finish.done.text', { date: formatDateTime(finishedAt, locale) })"
    :state="finishedAt === null ? undefined : 'configured'"
    data-part="zendesk-finish-step"
  >
    <p
      v-if="finishedAt !== null"
      data-part="zendesk-finished"
    >
      {{ t('zendeskImport.finish.done.brands', { count: brandCount }) }}
    </p>
    <div
      v-else
      class="cfg-card__foot"
    >
      <UiButton
        data-part="zendesk-finish"
        :busy="busy"
        :blocked="!canFinish"
        :blocked-reason="canFinish ? undefined : t('zendeskImport.finish.busy')"
        @click="confirming = true"
      >
        {{ t('zendeskImport.finish.submit') }}
      </UiButton>
    </div>
    <UiDialog
      :open="confirming"
      :title="t('zendeskImport.finish.confirm.title')"
      @close="confirming = false"
    >
      <p>{{ t('zendeskImport.finish.confirm.text') }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="confirming = false"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="zendesk-confirm-finish"
          @click="confirm"
        >
          {{ t('zendeskImport.finish.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </ConfigCard>
</template>
