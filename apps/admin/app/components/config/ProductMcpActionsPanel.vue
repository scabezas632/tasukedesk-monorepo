<script setup lang="ts">
import { useId } from 'vue';
import type { ProductMcpActions } from '@tasuke/sdk';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import { actionPartOf, MCP_ACTIONS } from '../../utils/mcp-actions';
import type { McpAction } from '../../utils/mcp-actions';

/**
 * ADR-0153 §5 and ADR-0156 §8 (presentational): the MCP actions switches of one product, off by default: «Responder desde asistentes de IA» and the four groups of
 * ADR-0156 (edit tickets, internal notes, escalate, Linear issues). Turning one on needs no third-party notice of its own (the one of each assistant was accepted when the
 * assistant got the permission). Without `actions.mayConfigure` (a PRODUCT_ADMIN the organization does not delegate it to) the switches are shown but disabled. The API
 * decides who may. Actions are not content: this panel is apart from `ProductMcpContentPanel`. `notes` adds a line under a switch (how many products have it on, when
 * they differ; `note` is the one of replying); `hints` replaces the switch's own (all the products at once say «cada producto»; `hint` is the one of replying).
 */
const props = defineProps<{
  productName: string;
  actions: ProductMcpActions;
  busy: boolean;
  error?: string;
  note?: string;
  hint?: string;
  notes?: Partial<Record<McpAction, string>>;
  hints?: Partial<Record<McpAction, string>>;
}>();
const emit = defineEmits<{ change: [action: McpAction, value: boolean] }>();
const { t } = useI18n();
/** The copy of a switch: replying keeps `productReply`, each group its own under `productReply.groups`. */
const labelKey = (action: McpAction): string => (action === 'reply' ? 'aiAssistants.actions.productReply.label' : `aiAssistants.actions.productReply.groups.${action}.label`);
const hintKey = (action: McpAction): string => (action === 'reply' ? 'aiAssistants.actions.productReply.hint' : `aiAssistants.actions.productReply.groups.${action}.hint`);
const noteOf = (action: McpAction): string | undefined => props.notes?.[action] ?? (action === 'reply' ? props.note : undefined);
const hintOf = (action: McpAction): string => props.hints?.[action] ?? (action === 'reply' ? props.hint : undefined) ?? t(hintKey(action));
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
    <template
      v-for="action in MCP_ACTIONS"
      :key="action"
    >
      <UiSwitch
        :data-part="`product-mcp-${actionPartOf(action)}`"
        :model-value="actions[action]"
        :label="t(labelKey(action))"
        :hint="hintOf(action)"
        :disabled="busy || !actions.mayConfigure"
        @update:model-value="(value) => emit('change', action, value)"
      />
      <p
        v-if="noteOf(action)"
        class="mcp-actions__line"
        :data-part="`product-mcp-${actionPartOf(action)}-note`"
      >
        {{ noteOf(action) }}
      </p>
    </template>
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
