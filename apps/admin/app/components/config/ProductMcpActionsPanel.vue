<script setup lang="ts">
import { useId } from 'vue';
import type { ProductMcpActions } from '@tasuke/sdk';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * ADR-0153 §5 (presentational): the MCP actions switches of one product, off by default: today «Responder desde asistentes de IA». Turning it on needs no third-party
 * notice of its own (the one of each assistant was accepted when the assistant got the permission). Without `actions.mayConfigure` (a PRODUCT_ADMIN the organization
 * does not delegate it to) the switch is shown but disabled. The API decides who may. Actions are not content: this panel is apart from `ProductMcpContentPanel`.
 * `note` adds a line under the switch (how many products have it on, when they differ); `hint` replaces the switch's own (all the products at once say «cada producto»).
 */
defineProps<{ productName: string; actions: ProductMcpActions; busy: boolean; error?: string; note?: string; hint?: string }>();
const emit = defineEmits<{ change: [reply: boolean] }>();
const { t } = useI18n();
/** One per card: the catalog renders a panel per product, so a fixed id would repeat in the page. */
const titleId = `${useId()}-title`;
</script>

<template>
  <section
    class="mcp-actions cfg-card"
    :aria-labelledby="titleId"
    data-part="product-mcp-actions"
  >
    <h2
      :id="titleId"
      class="mcp-actions__title"
    >
      {{ t('aiAssistants.actions.productReply.title') }}
    </h2>
    <p class="mcp-actions__line">
      {{ t('aiAssistants.actions.productReply.description', { product: productName }) }}
    </p>
    <UiNotice
      v-if="!actions.mayConfigure"
      tone="fact"
      silent
      compact
      data-part="product-mcp-actions-read-only"
    >
      {{ t('aiAssistants.actions.productReply.readOnly') }}
    </UiNotice>
    <UiSwitch
      data-part="product-mcp-reply"
      :model-value="actions.reply"
      :label="t('aiAssistants.actions.productReply.label')"
      :hint="hint ?? t('aiAssistants.actions.productReply.hint')"
      :disabled="busy || !actions.mayConfigure"
      @update:model-value="(value) => emit('change', value)"
    />
    <p
      v-if="note"
      class="mcp-actions__line"
      data-part="product-mcp-reply-note"
    >
      {{ note }}
    </p>
    <UiNotice
      v-if="error"
      tone="error"
      compact
      data-part="product-mcp-actions-error"
    >
      {{ error }}
    </UiNotice>
  </section>
</template>

<style scoped>
.mcp-actions {
  display: grid;
  gap: var(--space-3);
  margin-block-end: var(--space-4);
}

.mcp-actions__title {
  margin: 0;
  font-size: var(--text-lg);
}

.mcp-actions__line {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
