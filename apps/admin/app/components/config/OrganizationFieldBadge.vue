<script setup lang="ts">
/** ADR-0120 §12: «De la organización», beside the name of a field the product uses from the organization; the word, never an internal value. */
const { t } = useI18n();
</script>

<template>
  <span
    class="org-badge"
    data-part="organization-badge"
  >{{ t('config.formFields.organization.badge') }}</span>
</template>

<style scoped>
.org-badge {
  display: inline-block;
  margin-inline-start: var(--space-2);
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-ink-muted);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
