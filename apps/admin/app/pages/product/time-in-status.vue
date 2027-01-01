<script setup lang="ts">
/** The address of «Tiempo en estado» before it was a dashboard (ADR-0192 §8): it opens the dashboards of the product, keeping the parameters. */
definePageMeta({ redirect: (to) => ({ path: '/product/dashboards', query: to.query }) });
</script>

<template>
  <div />
</template>
