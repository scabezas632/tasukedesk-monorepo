<script setup lang="ts">
import EscalationQueueView from '../../components/escalations/EscalationQueueView.vue';

/** «Derivaciones»: the escalations of the teams whose queue the agent reads in the product (ADR-0055 §1, ADR-0129, ADR-0161). */
const { t } = useI18n();
useHead({ title: () => t('escalations.queue.title') });
</script>

<template>
  <EscalationQueueView screen="queue" />
</template>
