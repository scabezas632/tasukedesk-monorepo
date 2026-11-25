<script setup lang="ts">
import type { McpContentDelegation } from '@tasuke/sdk';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0104 §7 (presentational): whether the administrator of each product may turn the MCP content of their own products on and off, one flag for the four kinds,
 * off by default. Withdrawing it leaves the switches already on as they are. The page owns the call; the API decides who may (the organization's administrator).
 */
defineProps<{ delegation: McpContentDelegation; busy: boolean }>();
const emit = defineEmits<{ change: [value: boolean] }>();
const { t } = useI18n();
</script>

<template>
  <section
    class="delegation cfg-card"
    aria-labelledby="mcp-content-delegation-title"
    data-part="mcp-content-delegation"
  >
    <h2
      id="mcp-content-delegation-title"
      class="delegation__title"
    >
      {{ t('aiAssistants.delegation.title') }}
    </h2>
    <UiSwitch
      data-part="mcp-content-delegation-switch"
      :model-value="delegation.productAdminsMayConfigure"
      :label="t('aiAssistants.delegation.label')"
      :hint="t('aiAssistants.delegation.hint')"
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
