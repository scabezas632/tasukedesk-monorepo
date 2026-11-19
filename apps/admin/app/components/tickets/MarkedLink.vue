<script setup lang="ts">
import { computed } from 'vue';
import { MESSAGE_LINK_REL, outboundHref, webAddressOf } from '../../utils/outbound-links';

/**
 * A link of an e-mail or an imported comment by its words (ADR-0108 §4-§5): it opens like the bare addresses of `LinkedText`, another site through `/redirect`, a page of
 * the panel directly, in a new tab with no way back. Its words are its accessible name; the full address shows on hover, as `/redirect` shows it before leaving. An address
 * that is not http or https never comes here (`inlineSegments` keeps its mark as text); if one did, the words stay text.
 */
const props = defineProps<{ text: string; href: string }>();
const target = computed(() => {
  const address = webAddressOf(props.href);
  return address === undefined ? undefined : outboundHref(address, window.location.origin);
});
</script>

<template>
  <a
    v-if="target !== undefined"
    :href="target"
    target="_blank"
    :rel="MESSAGE_LINK_REL"
    :title="href"
    data-part="message-link"
  >{{ text }}</a>
  <template v-else>{{ text }}</template>
</template>
