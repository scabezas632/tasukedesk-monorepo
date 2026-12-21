<script setup lang="ts">
/** «+N» after the number of an escalation that is about several tickets (ADR-0066): how many more there are, in words for a screen reader. */
defineProps<{ others: number }>();
const { t } = useI18n();
</script>

<template>
  <span
    v-if="others > 0"
    class="more"
    data-part="more"
  ><span aria-hidden="true">+{{ others }}</span><span class="sr-only">{{ t('escalations.table.more', { n: others }, others) }}</span></span>
</template>

<style scoped>
.more {
  flex: none;
  margin-inline-start: calc(-1 * var(--space-1));
  font-weight: 700;
  color: var(--color-ink-muted);
}
</style>
