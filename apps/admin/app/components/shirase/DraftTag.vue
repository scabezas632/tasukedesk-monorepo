<script setup lang="ts">
/** «Borrador»: among others that customers see, one that nobody published. */
const { t } = useI18n();
</script>

<template>
  <span class="draft-tag">{{ t('shirase.bulletins.draft') }}</span>
</template>

<style scoped>
.draft-tag {
  flex: none;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
