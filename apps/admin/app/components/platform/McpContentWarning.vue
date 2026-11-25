<script setup lang="ts">
import { computed } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { aiAssistantText } from '../../utils/ai-assistants';
import { mcpContentWarningKeys } from '../../utils/mcp-content';
import type { McpContentKind } from '../../utils/mcp-content';

/**
 * ADR-0104 §8 (presentational): the fixed third-party warning of one kind of ticket content, shown when it is turned on, before anything changes. It names the
 * provider of each assistant that would receive it (`clients`: the one assistant on its page, or every assistant with the permission on a product). For
 * Slackbot it adds that the answer may land in a Slack channel and, for internal notes and escalation dialogue, explicitly that the question and the answer may
 * happen in an `external` (Slack Connect) channel shared with another company. Only «Aceptar y habilitar» emits `accept`. With no assistant to receive it, it
 * says that turning it on has no effect yet.
 */
const props = defineProps<{ kind: McpContentKind; clients: readonly string[]; busy: boolean }>();
const emit = defineEmits<{ accept: []; cancel: [] }>();
const { t, te, locale } = useI18n();

const kindLabel = computed(() => t(`aiAssistants.content.kinds.${props.kind}.label`));
const list = (items: string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(items);
const providers = computed(() => list([...new Set(props.clients.map((client) => aiAssistantText(t, te, client, 'provider')))]));
/** Every sentence of the warning, the kind's first, then what each assistant adds (Slackbot: the channel), once each. */
const sentences = computed(() => {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const client of props.clients) {
    for (const key of mcpContentWarningKeys(client, props.kind)) {
      const line = t(key, { provider: providers.value, client: aiAssistantText(t, te, client, 'name') });
      if (!seen.has(line)) lines.push(line);
      seen.add(line);
    }
  }
  return lines;
});
</script>

<template>
  <UiNotice
    tone="warning"
    :title="clients.length > 0 ? t('aiAssistants.content.warning.title', { kind: kindLabel, provider: providers }) : kindLabel"
    data-part="mcp-content-warning"
    :data-kind="kind"
  >
    <template v-if="clients.length > 0">
      <p
        v-for="line in sentences"
        :key="line"
        class="warning__line"
      >
        {{ line }}
      </p>
      <p class="warning__line">
        {{ t('aiAssistants.content.warning.retention', { provider: providers }) }}
      </p>
    </template>
    <p
      v-else
      class="warning__line"
      data-part="mcp-content-no-clients"
    >
      {{ t('aiAssistants.productContent.noClients') }}
    </p>
    <template #actions>
      <UiButton
        data-part="mcp-content-accept"
        :busy="busy"
        :disabled="busy"
        @click="emit('accept')"
      >
        {{ t('aiAssistants.content.warning.accept') }}
      </UiButton>
      <UiButton
        variant="secondary"
        data-part="mcp-content-cancel"
        :disabled="busy"
        @click="emit('cancel')"
      >
        {{ t('aiAssistants.content.warning.cancel') }}
      </UiButton>
    </template>
  </UiNotice>
</template>

<style scoped>
.warning__line {
  margin: 0 0 var(--space-2);
}
</style>
