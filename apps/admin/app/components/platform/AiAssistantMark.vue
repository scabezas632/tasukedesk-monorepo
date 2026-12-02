<script setup lang="ts">
import { computed } from 'vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';

/**
 * The picture of an AI assistant on its tile, its page and the «IAs conectadas» card: decorative (`aria-hidden`), because the name is always written next to
 * it. By default each client shows a generic icon of the panel's own set (`CLIENT_ICONS`, `FALLBACK_ICON` for any other client): a brand mark is never
 * redrawn or approximated.
 * OFFICIAL LOGO SLOT: put the provider's official asset (from its press kit, used as its guidelines say and only with its owner's permission) in
 * `OFFICIAL_LOGOS` under the client id, and it replaces the generic icon; nothing else changes.
 */
const OFFICIAL_LOGOS: Readonly<Record<string, string | undefined>> = {};

// Generic icons of the panel's own set, never brand logos (ADR-0132 §1); the set has no closer one for Gemini than `link`.
const CLIENT_ICONS: Readonly<Record<string, IconName | undefined>> = { slackbot: 'message', claude: 'sparkle', chatgpt: 'quote', cursor: 'code', gemini: 'link', 'mcp-remote': 'plug' };
const FALLBACK_ICON: IconName = 'plug';

/** `name` is the client's name the caller writes next to the mark; the mark itself draws no text. */
const props = defineProps<{ client: string; name: string }>();
const logo = computed(() => OFFICIAL_LOGOS[props.client]);
const icon = computed(() => CLIENT_ICONS[props.client] ?? FALLBACK_ICON);
</script>

<template>
  <span
    class="assistant-mark"
    data-part="assistant-mark"
    :data-client="client"
    aria-hidden="true"
  >
    <img
      v-if="logo"
      class="assistant-mark__logo"
      data-part="assistant-logo"
      :src="logo"
      alt=""
    >
    <UiIcon
      v-else
      data-part="assistant-icon"
      :name="icon"
      :size="24"
    />
  </span>
</template>

<style scoped>
.assistant-mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  overflow: hidden;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.assistant-mark__logo {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
