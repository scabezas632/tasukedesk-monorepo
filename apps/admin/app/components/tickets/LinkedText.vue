<script setup lang="ts">
import { computed } from 'vue';
import { MESSAGE_LINK_REL, linkedParts } from '../../utils/outbound-links';

/**
 * The words of a PLAIN part of a message as text, with each bare http or https address a link whose words are the address (ADR-0108 §2, §6): another site through
 * `/redirect`, a page of the panel directly, always in a new tab with no way back. Nothing is HTML: the text is drawn as text, so the caller's `white-space` keeps its lines.
 */
const props = defineProps<{ text: string }>();
const parts = computed(() => linkedParts(props.text, window.location.origin));
</script>

<template>
  <template
    v-for="(part, index) in parts"
    :key="index"
  >
    <template v-if="part.kind === 'text'">{{ part.text }}</template>
    <a
      v-else
      :href="part.href"
      target="_blank"
      :rel="MESSAGE_LINK_REL"
      data-part="message-link"
    >{{ part.text }}</a>
  </template>
</template>
