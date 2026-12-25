<script setup lang="ts">
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §7: whether passing the exam of an article gives a certificate, and what it proves. It carries the name of the academy, which only the administrator of the product
 * sets: while it has none (`academyName`), nobody gets it.
 */
defineProps<{ modelValue: boolean; academyName: string | null }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const { t } = useI18n();
</script>

<template>
  <div data-part="certificate-option">
    <UiCheckbox
      :model-value="modelValue"
      :label="t('dojo.certificate.label.article')"
      data-part="certificate"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <p class="certificate__hint">
      {{ t('dojo.certificate.hint.article') }}
    </p>
    <UiNotice
      v-if="modelValue && academyName === null"
      class="certificate__no-name"
      tone="warning"
      compact
      data-part="certificate-no-name"
    >
      {{ t('dojo.certificate.noName') }}
    </UiNotice>
  </div>
</template>

<style scoped>
.certificate__hint {
  max-width: 65ch;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.certificate__no-name {
  margin-top: var(--space-2);
}
</style>
