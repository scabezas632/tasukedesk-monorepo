<script setup lang="ts">
/**
 * The logo of the screens outside the shell. The full lockup is for light grounds only, so the dark theme shows the mark instead (ADR-0097 §8). `data-theme`
 * decides through CSS, with no script: the hidden image leaves the accessibility tree, so exactly one image carries the name.
 * `onDark`: the ground is dark in every theme (the indigo cover of the sign-in frame), so it is always the mark, with the name written beside it in the title face; the image says the name
 * and the written word is hidden from assistive technology, so the name is said once.
 */
withDefaults(defineProps<{ onDark?: boolean }>(), { onDark: false });
</script>

<template>
  <span
    class="brand-lockup"
    :class="{ 'brand-lockup--on-dark': onDark }"
  >
    <template v-if="onDark">
      <img
        class="brand-lockup__on-dark"
        src="/brand/logo-mark-on-dark.webp"
        width="144"
        height="87"
        alt="Tasuke Desk"
      >
      <span
        class="brand-lockup__word"
        data-part="brand-word"
        aria-hidden="true"
      >Tasuke Desk</span>
    </template>
    <template v-else>
      <img
        class="brand-lockup__full"
        src="/brand/logo-lockup.webp"
        width="960"
        height="187"
        alt="Tasuke Desk"
      >
      <img
        class="brand-lockup__mark"
        src="/brand/logo-mark-on-dark.webp"
        width="144"
        height="87"
        alt="Tasuke Desk"
        loading="lazy"
      >
    </template>
  </span>
</template>

<style scoped>
.brand-lockup {
  display: block;
}

.brand-lockup__full {
  display: block;
  width: min(100%, 18rem);
  height: auto;
}

.brand-lockup__mark {
  display: none;
  width: 6rem;
  height: auto;
}

:root[data-theme='dark'] .brand-lockup__full {
  display: none;
}

:root[data-theme='dark'] .brand-lockup__mark {
  display: block;
}

.brand-lockup--on-dark {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.brand-lockup__on-dark {
  display: block;
  width: 3rem;
  height: auto;
}

.brand-lockup__word {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 800;
  line-height: var(--leading-tight);
  color: var(--color-rail-ink);
}
</style>
