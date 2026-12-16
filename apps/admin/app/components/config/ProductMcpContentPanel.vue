<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { McpClients, ProductMcpContent } from '@tasuke/sdk';
import UiNotice from '../ui/UiNotice.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import McpContentWarning from '../platform/McpContentWarning.vue';
import { aiAssistantText } from '../../utils/ai-assistants';
import { clientsAllowed, contentOf, MCP_CONTENT_KINDS } from '../../utils/mcp-content';
import type { McpContentFlags, McpContentKind } from '../../utils/mcp-content';

/**
 * ADR-0104 §7, §8 (presentational): the five MCP content switches of one product, off by default. Turning one on shows its third-party warning with the assistants
 * that have that permission (`clients`, the organization's list) and only «Aceptar y habilitar» emits `change` with the five switches; turning one off emits at once.
 * Without `content.mayConfigure` (a PRODUCT_ADMIN the organization does not delegate it to) the switches are shown but disabled. The API decides who may.
 * `clients` null means the organization's assistants are not known (still loading, or the read failed): no warning can name who would receive a kind, so a kind
 * that is off cannot be turned on until they are, and the panel says so; one that is on can always be turned off. That nobody receives a kind is said only for
 * a list that is known and holds nobody with that permission. `notes` adds a line under a kind's switch (how many products have it on, when they differ).
 */
const props = defineProps<{ productName: string; content: ProductMcpContent; clients: McpClients | null; busy: boolean; error?: string; notes?: Partial<Record<McpContentKind, string>> }>();
const emit = defineEmits<{ change: [content: McpContentFlags] }>();
const { t, te, locale } = useI18n();

const pending = ref<McpContentKind>();
const saved = computed(() => contentOf(props.content));
const clientsKnown = computed(() => props.clients !== null);
// A saved change closes the warning of its own kind only: saving another kind meanwhile leaves the open one as it was.
watch(saved, (now, before) => {
  if (pending.value !== undefined && now[pending.value] !== before[pending.value]) pending.value = undefined;
});
watch(clientsKnown, (known) => {
  if (!known) pending.value = undefined;
});

const names = (kind: McpContentKind): string =>
  new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(clientsAllowed(props.clients, kind).map((client) => aiAssistantText(t, te, client, 'name')));

function choose(kind: McpContentKind, value: boolean): void {
  if (value) {
    if (clientsKnown.value) pending.value = kind;
    return;
  }
  if (pending.value === kind) pending.value = undefined;
  else emit('change', { ...saved.value, [kind]: false });
}
</script>

<template>
  <section
    class="mcp-content cfg-card"
    aria-labelledby="mcp-content-title"
    data-part="product-mcp-content"
  >
    <h2
      id="mcp-content-title"
      class="mcp-content__title"
    >
      {{ t('aiAssistants.productContent.title') }}
    </h2>
    <p class="mcp-content__line">
      {{ t('aiAssistants.productContent.description', { product: productName }) }}
    </p>
    <UiNotice
      v-if="!content.mayConfigure"
      tone="fact"
      silent
      compact
      data-part="product-mcp-content-read-only"
    >
      {{ t('aiAssistants.productContent.readOnly') }}
    </UiNotice>
    <UiNotice
      v-else-if="!clientsKnown"
      tone="warning"
      silent
      compact
      data-part="product-mcp-content-clients-unknown"
    >
      {{ t('aiAssistants.productContent.clientsUnknown') }}
    </UiNotice>
    <div
      v-for="kind in MCP_CONTENT_KINDS"
      :key="kind"
      class="mcp-content__kind"
      :data-kind="kind"
    >
      <UiSwitch
        :data-part="`product-mcp-content-${kind}`"
        :model-value="saved[kind] || pending === kind"
        :label="t(`aiAssistants.content.kinds.${kind}.label`)"
        :hint="clientsKnown && clientsAllowed(clients, kind).length > 0 ? t('aiAssistants.productContent.clients', { clients: names(kind) }) : t(`aiAssistants.content.kinds.${kind}.hint`)"
        :disabled="busy || !content.mayConfigure || (!clientsKnown && !saved[kind])"
        @update:model-value="(value) => choose(kind, value)"
      />
      <p
        v-if="notes?.[kind]"
        class="mcp-content__note"
        :data-part="`product-mcp-content-${kind}-note`"
      >
        {{ notes[kind] }}
      </p>
      <McpContentWarning
        v-if="pending === kind && clientsKnown"
        :kind="kind"
        :clients="clientsAllowed(clients, kind)"
        :busy="busy"
        @accept="emit('change', { ...saved, [kind]: true })"
        @cancel="pending = undefined"
      />
    </div>
    <UiNotice
      v-if="error"
      tone="error"
      compact
      data-part="product-mcp-content-error"
    >
      {{ error }}
    </UiNotice>
  </section>
</template>

<style scoped>
.mcp-content {
  display: grid;
  gap: var(--space-3);
  margin-block-end: var(--space-4);
}

.mcp-content__title {
  margin: 0;
  font-size: var(--text-lg);
}

.mcp-content__line {
  margin: 0;
  color: var(--color-ink-muted);
}

.mcp-content__kind {
  display: grid;
  gap: var(--space-2);
}

.mcp-content__note {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
