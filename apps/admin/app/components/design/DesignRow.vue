<script setup lang="ts">
/** Specimens side by side where there is room and one under the other where there is not (320 px). */
</script>

<template>
  <div class="row">
    <slot />
  </div>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--space-4);
  min-width: 0;
}
</style>
