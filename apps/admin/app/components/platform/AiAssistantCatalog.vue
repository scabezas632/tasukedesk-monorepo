<script setup lang="ts">
import type { McpClientStanding } from '@tasuke/sdk';
import UiNotice from '../ui/UiNotice.vue';
import AiAssistantMark from './AiAssistantMark.vue';
import AiAssistantState from './AiAssistantState.vue';
import { aiAssistantAddress, aiAssistantText } from '../../utils/ai-assistants';

/**
 * ADR-0103 §6: the catalog of «Asistentes de IA», one tile per client the API knows, in its order: the picture, the name, one line on what it does and where it
 * stands. The whole tile is the link to the client's own page, where it is enabled or disabled; a client the API adds is one more tile, with no new page.
 */
defineProps<{ catalog: readonly McpClientStanding[] }>();
const { t, te } = useI18n();
const text = (client: string, part: 'name' | 'description'): string => aiAssistantText(t, te, client, part);
</script>

<template>
  <div class="assistants">
    <ul
      class="assistants__list"
      data-part="assistant-catalog"
    >
      <li
        v-for="standing in catalog"
        :key="standing.client"
      >
        <NuxtLink
          class="assistant-tile"
          data-part="assistant-tile"
          :data-client="standing.client"
          :to="aiAssistantAddress(standing.client)"
        >
          <AiAssistantMark
            :client="standing.client"
            :name="text(standing.client, 'name')"
          />
          <span class="assistant-tile__body">
            <span
              class="assistant-tile__name"
              data-part="assistant-name"
            >{{ text(standing.client, 'name') }}</span>
            <span
              class="assistant-tile__line"
              data-part="assistant-description"
            >{{ text(standing.client, 'description') }}</span>
            <AiAssistantState :standing="standing" />
          </span>
        </NuxtLink>
      </li>
    </ul>
    <UiNotice
      v-if="catalog.every((standing) => !standing.enabled)"
      tone="fact"
      silent
      data-part="assistants-none-enabled"
    >
      {{ t('aiAssistants.noneEnabled') }}
    </UiNotice>
  </div>
</template>

<style scoped>
.assistants {
  display: grid;
  gap: var(--space-3);
}

.assistants__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.assistant-tile {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  min-height: var(--tap);
  height: 100%;
  padding: var(--space-4);
  color: var(--color-ink);
  text-decoration: none;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.assistant-tile:hover .assistant-tile__name {
  color: var(--color-action-text);
  text-decoration: underline;
}

.assistant-tile__body {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
}

.assistant-tile__name {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
}

.assistant-tile__line {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
