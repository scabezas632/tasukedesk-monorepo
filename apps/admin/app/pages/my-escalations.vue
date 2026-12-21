<script setup lang="ts">
import EscalationQueueView from '../components/escalations/EscalationQueueView.vue';

/** «Mis derivaciones»: the escalations of the tickets the agent works as help desk, in every product (ADR-0056 §5, ADR-0062, ADR-0161). */
const { t } = useI18n();
useHead({ title: () => t('escalations.mine.title') });
</script>

<template>
  <EscalationQueueView screen="mine" />
</template>
