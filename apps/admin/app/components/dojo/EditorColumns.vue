<template>
  <!-- What is written in Dojo and, beside it where there is room or under it, what is said of it. -->
  <div class="columns">
    <div class="columns__grid">
      <slot />
      <div class="columns__side">
        <slot name="side" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.columns {
  min-width: 0;
  container: editor-columns / inline-size;
}

.columns__grid,
.columns__side {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-content: start;
  min-width: 0;
}

@container editor-columns (min-width: 60rem) {
  .columns__grid {
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem);
    align-items: start;
  }
}
</style>
