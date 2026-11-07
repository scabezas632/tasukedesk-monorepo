<script setup lang="ts">
import { computed } from 'vue';

/**
 * The picture of an AI assistant on its tile and its page: decorative (`aria-hidden`), because the name is always written next to it. The repository holds no
 * official mark of any provider, and a brand mark is never redrawn or approximated, so each client shows a neutral monogram from the design tokens.
 * OFFICIAL LOGO SLOT: put the provider's official asset (from its press kit, used as its guidelines say) in `OFFICIAL_LOGOS` under the client id, and it
 * replaces the monogram; nothing else changes.
 */
const OFFICIAL_LOGOS: Readonly<Record<string, string | undefined>> = {};

const props = defineProps<{ client: string; name: string }>();
const logo = computed(() => OFFICIAL_LOGOS[props.client]);
const initial = computed(() => props.name.trim().charAt(0).toLocaleUpperCase());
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
    <span
      v-else
      class="assistant-mark__initial"
      data-part="assistant-monogram"
    >{{ initial }}</span>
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

.assistant-mark__initial {
  font-family: var(--font-display, inherit);
  font-size: var(--text-lg, 1.125rem);
  font-weight: 700;
}

.assistant-mark__logo {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
