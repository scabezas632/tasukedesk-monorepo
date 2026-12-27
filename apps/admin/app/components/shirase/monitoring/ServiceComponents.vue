<script setup lang="ts">
import UiMultiSelect from '../../ui/UiMultiSelect.vue';

/** What a customer notices when a service fails, chosen in the row of the service. */
defineProps<{ name: string; options: ReadonlyArray<{ value: string; label: string }>; modelValue: readonly string[] }>();
defineEmits<{ 'update:modelValue': [componentIds: string[]] }>();
const { t } = useI18n();
</script>

<template>
  <UiMultiSelect
    class="given"
    :model-value="modelValue"
    :label="t('shirase.monitoring.services.componentsOf', { name })"
    :placeholder="t(`shirase.monitoring.services.${modelValue.length > 0 ? 'components' : 'choose'}`)"
    :options="options"
    @update:model-value="$emit('update:modelValue', $event)"
  />
</template>

<style scoped>
/* It stands alone in its row, not in a bar of filters: the height and the corners of a field, and its list opens towards the page. */
.given :deep(.multi__trigger) {
  align-items: flex-start;
  width: 16rem;
  min-height: var(--tap);
  padding-inline-start: var(--space-3);
  font-size: var(--text-base);
  border-radius: var(--radius-md);
}

.given :deep(.multi__panel) {
  inset-inline: auto 0;
}

/* On a phone it goes under the name, as wide as the row. */
@media (max-width: 47.99rem) {
  .given,
  .given :deep(.menu) {
    flex: 1;
    min-width: 0;
  }

  .given :deep(.multi__trigger) {
    width: 100%;
    max-width: none;
  }

  .given :deep(.multi__panel) {
    inset-inline: 0 auto;
  }
}
</style>
