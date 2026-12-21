<script setup lang="ts">
import type { AgentHue } from '../../utils/agent-hue';
import UiAgentMark from '../ui/UiAgentMark.vue';

/**
 * Who has a row or a card of a queue: their mark, then their name, which gives way with an ellipsis and, where there is no room for it, leaves the mark alone (`QueueTable`, the cards). `under` is a few quiet
 * words under the name.
 */
defineProps<{ name: string; mark?: { readonly initials: string; readonly src?: string | undefined; readonly hue?: AgentHue | undefined } | undefined; part?: string; under?: string | undefined }>();
</script>

<template>
  <span class="assignee__who">
    <UiAgentMark
      size="row"
      :initials="mark?.initials"
      :src="mark?.src"
      :hue="mark?.hue"
    />
    <span class="assignee__name">
      <span
        class="assignee__line"
        :data-part="part ?? 'assignee'"
      >{{ name }}</span>
      <span
        v-if="under"
        class="assignee__line assignee__under row__under"
        data-part="not-taken"
      >{{ under }}</span>
    </span>
  </span>
</template>

<style scoped>
.assignee__who {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 100%;
}

.assignee__name {
  min-width: 0;
}

.assignee__line {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assignee__under {
  font-size: var(--text-xs);
  line-height: 1.125rem;
  color: var(--color-ink-muted);
}
</style>
