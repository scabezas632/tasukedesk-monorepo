<script setup lang="ts">
import { computed } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/** A refused change of one field, under it (ADR-0102 §5.5): what happened, that the value was put back, and «Reintentar». Nothing when there is no refusal. */
const props = defineProps<{ code?: string | undefined }>();
defineEmits<{ retry: [] }>();
const { t, te } = useI18n();
const text = computed(() => (props.code === undefined ? undefined : te(`profile.errors.${props.code}`) ? t(`profile.errors.${props.code}`) : t('profile.errors.other')));
</script>

<template>
  <UiNotice
    v-if="text !== undefined"
    class="field-error"
    tone="error"
    compact
    data-part="field-error"
  >
    {{ text }}
    <template #actions>
      <UiButton
        variant="link"
        data-part="retry"
        @click="$emit('retry')"
      >
        {{ t('profile.retry') }}
      </UiButton>
    </template>
  </UiNotice>
</template>

<style scoped>
.field-error {
  margin-top: var(--space-2);
}
</style>
