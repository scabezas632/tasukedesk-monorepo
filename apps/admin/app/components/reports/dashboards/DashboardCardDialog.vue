<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult } from '@tasuke/sdk';
import { cardProblem } from '../../../utils/report-draft';
import type { DraftCard, DraftSources } from '../../../utils/report-draft';
import ConfigDialog from '../../config/ConfigDialog.vue';
import DashboardCardForm from './DashboardCardForm.vue';

/** The form of one card over the dashboard it is of (ADR-0192 §1 to §3), with what it would show beside it. The dashboard takes the card only when it is applied, and whole: nothing is missing in it. */
const props = defineProps<{ card: DraftCard | undefined; added: boolean; sources: DraftSources; hides: boolean; days: number; productIds: readonly string[]; preview: (card: ReportCardDefinition) => Promise<ReportCardResult> }>();
const emit = defineEmits<{ apply: [card: DraftCard]; close: [] }>();
const { t } = useI18n();

const writing = ref(props.card);
const marked = ref(false);
watch(() => props.card, (card) => {
  writing.value = card;
  marked.value = false;
});
function submit(): void {
  marked.value = true;
  if (writing.value !== undefined && cardProblem(writing.value) === undefined) emit('apply', { ...writing.value, title: writing.value.title.trim() });
}
</script>

<template>
  <ConfigDialog
    class="card-dialog"
    :open="card !== undefined"
    :title="t(`analytics.dashboards.editor.${added ? 'newCard' : 'editCard'}`)"
    :submit-label="t('analytics.dashboards.editor.apply')"
    sheet
    @submit="submit"
    @close="emit('close')"
  >
    <div class="card-dialog__work">
      <DashboardCardForm
        v-if="writing"
        :key="writing.key"
        :card="writing"
        :sources="sources"
        :hides="hides"
        :marked="marked"
        :days="days"
        :product-ids="productIds"
        :preview="preview"
        @change="writing = $event"
      />
    </div>
  </ConfigDialog>
</template>

<style scoped>
.card-dialog__work {
  padding-block: var(--space-4);
  container-type: inline-size;
}

@media (min-width: 48rem) {
  .card-dialog {
    width: min(68rem, calc(100vw - 2rem));
  }
}
</style>
