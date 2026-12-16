<script setup lang="ts">
import type { McpActionsDelegation } from '@tasuke/sdk';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0153 §5 (presentational): whether the administrator of each product may turn replying from AI assistants on in their own products, off by default and apart from
 * the delegation of the content. Withdrawing it leaves the switches already on as they are. The page owns the call; the API decides who may (the organization's administrator).
 */
defineProps<{ delegation: McpActionsDelegation; busy: boolean }>();
const emit = defineEmits<{ change: [value: boolean] }>();
const { t } = useI18n();
</script>

<template>
  <section
    class="delegation cfg-card"
    aria-labelledby="mcp-actions-delegation-title"
    data-part="mcp-actions-delegation"
  >
    <h2
      id="mcp-actions-delegation-title"
      class="delegation__title"
    >
      {{ t('aiAssistants.actions.delegation.title') }}
    </h2>
    <UiSwitch
      data-part="mcp-actions-delegation-switch"
      :model-value="delegation.productAdminsMayConfigure"
      :label="t('aiAssistants.actions.delegation.label')"
      :disabled="busy"
      @update:model-value="(value) => emit('change', value)"
    />
  </section>
</template>

<style scoped>
.delegation {
  display: grid;
  gap: var(--space-3);
  margin-block-start: var(--space-4);
}

.delegation__title {
  margin: 0;
  font-size: var(--text-lg);
}
</style>
