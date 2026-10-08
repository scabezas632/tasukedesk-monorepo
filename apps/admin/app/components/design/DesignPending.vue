<script setup lang="ts">
/** The place of a Ui component that is not built yet: it says so in words, so the catalog never looks complete when it is not. */
defineProps<{ component: string }>();
const { t } = useI18n();
</script>

<template>
  <p
    class="pending"
    data-design-pending
  >{{ t('design.pending', { component }) }}</p>
</template>

<style scoped>
.pending {
  padding: var(--space-4);
  background: var(--blocked-bg) var(--hatch);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
  font-weight: 600;
}
</style>
