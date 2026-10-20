<script setup lang="ts">
import { inject } from 'vue';
import { CONFIG_PAGE_ACTIONS } from './config-page-actions';

/**
 * The main action of a configuration screen, given by the panel that owns it (its dialog and its state stay there) and shown in the header of the `ConfigPage` around it (DESIGN.md, Target
 * layout: the page's one action button). Without a frame around it (a panel on its own) it stays where the panel put it.
 */
const target = inject(CONFIG_PAGE_ACTIONS, null);
</script>

<template>
  <Teleport
    v-if="target"
    :to="target"
    defer
  >
    <slot />
  </Teleport>
  <slot v-else />
</template>
