<script setup lang="ts">
/**
 * The logo of the screens outside the shell (login, setup, invitation, organization). The full lockup is for light grounds only, so the dark theme shows the mark instead (ADR-0097 §8). `data-theme`
 * decides through CSS, with no script: the hidden image leaves the accessibility tree, so exactly one image carries the name.
 */
</script>

<template>
  <span class="brand-lockup">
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
</style>
