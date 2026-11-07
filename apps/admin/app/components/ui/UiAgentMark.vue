<script setup lang="ts">
import { computed, ref, watch } from 'vue';

/**
 * A person as a small round mark: their image when they have one (ADR-0102 §2, through the BFF), otherwise their initials in one neutral tone; a plain disc when their name
 * gives no initials (`''`), an empty dashed ring for nobody (`undefined`). Beside a name that is always in words it is decoration: the initials are generated content and the
 * image is `alt=""`, so assistive technology reads the name once. Only where the image stands alone (the profile's preview) does `alt` name it («Foto de perfil de …»).
 * An image that does not load falls back to the initials; a new address (a new version) tries again.
 */
const props = withDefaults(defineProps<{ initials?: string | undefined; src?: string | undefined; alt?: string | undefined; size?: 'list' | 'large' }>(), {
  initials: undefined,
  src: undefined,
  alt: undefined,
  size: 'list',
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
</script>

<template>
  <span
    class="agent-mark"
    :class="{ 'agent-mark--nobody': nobody, 'agent-mark--image': image !== undefined, 'agent-mark--large': size === 'large' }"
    data-part="agent-mark"
    :data-initials="initials === '' || image !== undefined ? undefined : initials"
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
