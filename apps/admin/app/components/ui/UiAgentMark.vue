<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AgentHue } from '../../utils/agent-hue';

/**
 * A person as a small round mark: their image when they have one (ADR-0102 §2, through the BFF), otherwise their initials; a plain disc when their name gives no initials
 * (`''`), an empty dashed ring for nobody (`undefined`). The initials and the plain disc of an agent wear the tone of their id (`hue`, §2.6: `agentHueOf`); without a hue
 * they keep the neutral tone, and nobody and an image never take one. Beside a name that is always in words it is decoration: the initials are generated content and the
 * image is `alt=""`, so assistive technology reads the name once. Only where the image stands alone (the profile's preview) does `alt` name it («Foto de perfil de …»).
 * An image that does not load falls back to the initials, in their tone; a new address (a new version) tries again.
 * Sizes: `list` beside a name in a list of choices, `row` for the assignee of a ticket in the inbox (ADR-0159 §3), level with its status seal, `message` beside a message of a conversation (ADR-0158 §2), `large` for the profile.
 */
const props = withDefaults(defineProps<{ initials?: string | undefined; src?: string | undefined; alt?: string | undefined; size?: 'list' | 'row' | 'message' | 'large'; hue?: AgentHue | undefined }>(), {
  initials: undefined,
  src: undefined,
  alt: undefined,
  size: 'list',
  hue: undefined,
});

const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
const nobody = computed(() => props.initials === undefined);
const image = computed(() => (nobody.value || failed.value ? undefined : props.src));
const named = computed(() => image.value !== undefined && props.alt !== undefined && props.alt !== '');
const tone = computed(() => (nobody.value || image.value !== undefined ? undefined : props.hue));
</script>

<template>
  <span
    class="agent-mark"
    :class="{ 'agent-mark--nobody': nobody, 'agent-mark--image': image !== undefined, 'agent-mark--row': size === 'row', 'agent-mark--message': size === 'message', 'agent-mark--large': size === 'large' }"
    data-part="agent-mark"
    :data-initials="initials === '' || image !== undefined ? undefined : initials"
    :data-hue="tone"
    :role="named ? 'img' : undefined"
    :aria-label="named ? alt : undefined"
    :aria-hidden="named ? undefined : 'true'"
  >
    <img
      v-if="image !== undefined"
      class="agent-mark__image"
      :src="image"
      :alt="named ? alt : ''"
      decoding="async"
      loading="lazy"
      @error="failed = true"
    >
  </span>
</template>

<style scoped>
.agent-mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.375rem;
  height: 1.375rem;
  overflow: hidden;
  font-size: 0.625rem;
  font-weight: 700;
  line-height: 1;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: 50%;
}

.agent-mark--row {
  width: 1.625rem;
  height: 1.625rem;
  font-size: 0.6875rem;
}

.agent-mark--message {
  width: 2.25rem;
  height: 2.25rem;
  font-size: var(--text-xs);
}

.agent-mark--large {
  width: 6rem;
  height: 6rem;
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
}

.agent-mark::before {
  content: attr(data-initials);
  content: attr(data-initials) / '';
}

/* ADR-0102 §2.6: the tone of an agent, from their id (utils/agent-hue.ts). The initials, or the plain disc, take its fill, ink and edge (tokens.css, both themes). */
.agent-mark[data-hue='rose'] {
  color: var(--color-agent-rose-ink);
  background: var(--color-agent-rose-fill);
  border-color: var(--color-agent-rose-edge);
}

.agent-mark[data-hue='clay'] {
  color: var(--color-agent-clay-ink);
  background: var(--color-agent-clay-fill);
  border-color: var(--color-agent-clay-edge);
}

.agent-mark[data-hue='sand'] {
  color: var(--color-agent-sand-ink);
  background: var(--color-agent-sand-fill);
  border-color: var(--color-agent-sand-edge);
}

.agent-mark[data-hue='olive'] {
  color: var(--color-agent-olive-ink);
  background: var(--color-agent-olive-fill);
  border-color: var(--color-agent-olive-edge);
}

.agent-mark[data-hue='sage'] {
  color: var(--color-agent-sage-ink);
  background: var(--color-agent-sage-fill);
  border-color: var(--color-agent-sage-edge);
}

.agent-mark[data-hue='teal'] {
  color: var(--color-agent-teal-ink);
  background: var(--color-agent-teal-fill);
  border-color: var(--color-agent-teal-edge);
}

.agent-mark[data-hue='sky'] {
  color: var(--color-agent-sky-ink);
  background: var(--color-agent-sky-fill);
  border-color: var(--color-agent-sky-edge);
}

.agent-mark[data-hue='plum'] {
  color: var(--color-agent-plum-ink);
  background: var(--color-agent-plum-fill);
  border-color: var(--color-agent-plum-edge);
}

.agent-mark--image {
  border-color: var(--color-line-tint);
}

.agent-mark__image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.agent-mark--nobody {
  background: transparent;
  border-style: dashed;
}

.agent-mark:not([data-initials])::before {
  content: none;
}
</style>
