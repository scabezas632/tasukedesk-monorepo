<script setup lang="ts">
import { aiAssistantAddress, aiAssistantText, MCP_REMOTE_VERSION } from '../../utils/ai-assistants';

/**
 * ADR-0133 §3, §5: what the agent needs to know to use the `mcp-remote` bridge from Claude Desktop (the requirements, where the file is, where the tokens stay), and
 * that the apps which connect by themselves have their own client and page. Presentational: the page of the client decides when it shows.
 */
const { t, te } = useI18n();
const native = ['cursor', 'gemini'] as const;
const nameOf = (client: string): string => aiAssistantText(t, te, client, 'name');
</script>

<template>
  <div
    class="guide"
    data-part="assistant-local-app-guide"
  >
    <p class="guide__label">
      {{ t('aiAssistants.localApp.requirements.title') }}
    </p>
    <ul
      class="guide__list"
      data-part="assistant-local-app-requirements"
    >
      <li>{{ t('aiAssistants.localApp.requirements.node') }}</li>
      <li>{{ t('aiAssistants.localApp.requirements.allowed') }}</li>
      <li>{{ t('aiAssistants.localApp.requirements.where') }}</li>
      <li>{{ t('aiAssistants.localApp.requirements.restart') }}</li>
      <li>{{ t('aiAssistants.localApp.requirements.tokens') }}</li>
    </ul>
    <p
      class="guide__line"
      data-part="assistant-local-app-version"
    >
      {{ t('aiAssistants.localApp.version', { version: MCP_REMOTE_VERSION }) }}
    </p>
    <p
      class="guide__line"
      data-part="assistant-local-app-native"
    >
      {{ t('aiAssistants.localApp.native') }}
      <template
        v-for="(client, index) in native"
        :key="client"
      >
        <NuxtLink
          :to="aiAssistantAddress(client)"
          :data-client="client"
        >
          {{ nameOf(client) }}
        </NuxtLink>{{ index < native.length - 1 ? ', ' : '.' }}
      </template>
    </p>
  </div>
</template>

<style scoped>
.guide {
  display: grid;
  gap: var(--space-2);
  width: 100%;
}

.guide__label {
  margin: 0;
  font-weight: 700;
}

.guide__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-left: var(--space-4);
}

.guide__line {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
