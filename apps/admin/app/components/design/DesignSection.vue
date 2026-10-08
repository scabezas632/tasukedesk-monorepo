<script setup lang="ts">
/** One section of the catalog: a heading, a sentence about it and its specimens. `id` is the anchor of the navigation and the key of `design.sections.<id>`. */
defineProps<{ id: string }>();
const { t } = useI18n();
</script>

<template>
  <section
    :id="id"
    class="sec"
    :aria-labelledby="`${id}-title`"
    :data-design-section="id"
  >
    <h3
      :id="`${id}-title`"
      class="sec__title"
    >{{ t(`design.sections.${id}.title`) }}</h3>
    <p class="sec__text">{{ t(`design.sections.${id}.text`) }}</p>
    <div class="sec__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.sec {
  padding-block: var(--space-5);
  border-top: 1px solid var(--color-line-strong);
  scroll-margin-top: var(--space-4);
}

.sec__title {
  font-size: var(--text-lg);
}

.sec__text {
  max-inline-size: 70ch;
  margin-block: var(--space-1) var(--space-4);
  color: var(--color-ink-muted);
}

.sec__body {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
</style>
