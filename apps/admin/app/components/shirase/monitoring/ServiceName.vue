<script setup lang="ts">
/** The name of a service as a tool writes it: somebody else's text, shown as text and nothing else. */
defineProps<{ name: string }>();
</script>

<template>
  <code
    class="service-name"
    data-part="service"
  >{{ name }}</code>
</template>

<style scoped>
.service-name {
  display: inline-block;
  max-width: 100%;
  padding: 0 var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
