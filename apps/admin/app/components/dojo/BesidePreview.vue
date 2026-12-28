<script setup lang="ts">
/** The frame of a page whose cards are drawn as they are written (presentational): the cards, and beside them what they look like, in sight while they scroll. One column where both do not fit, the preview last. */
</script>

<template>
  <div class="beside">
    <div class="beside__grid">
      <div class="beside__cards">
        <slot />
      </div>
      <div class="beside__preview">
        <slot name="preview" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.beside {
  container-type: inline-size;
}

.beside__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--space-4);
}

.beside__cards {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.beside__preview {
  min-width: 0;
}

@container (min-width: 60rem) {
  .beside__grid {
    grid-template-columns: minmax(30rem, 1fr) minmax(0, 40rem);
  }

  .beside__preview {
    position: sticky;
    top: calc(var(--pinned-row, 0px) + var(--space-4));
  }
}
</style>
