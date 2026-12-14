<script setup lang="ts">
import type { SaidAction } from '../../utils/automation-rule-runs';

/** What one action of a rule did, or would do in a trial (ADR-0148): «Prioridad: Normal → **Alta**», or one phrase, with the reason under it when it was refused. */
defineProps<{ said: SaidAction }>();
const { t } = useI18n();
</script>

<template>
  <div class="action-result">
    <span v-if="said.change">{{ said.what }}: {{ said.change.from }} <span aria-hidden="true">→</span><span class="sr-only">{{ t('config.automations.runs.became') }}</span> <strong>{{ said.change.to }}</strong></span>
    <span v-else>{{ said.what }}</span>
    <span
      v-if="said.reason"
      class="action-result__reason"
      data-part="action-refusal"
    >{{ said.reason }}</span>
  </div>
</template>

<style scoped>
.action-result {
  overflow-wrap: anywhere;
}
.action-result strong {
  font-weight: 600;
}
.action-result__reason {
  display: block;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
