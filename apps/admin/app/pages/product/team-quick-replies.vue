<script setup lang="ts">
/** The address of «Respuestas del equipo» before they joined one page (ADR-0080 §9): it opens «Respuestas rápidas» on that scope, keeping the other parameters. */
definePageMeta({ redirect: (to) => ({ path: '/product/quick-replies', query: { ...to.query, scope: 'team' } }) });
</script>

<template>
  <div />
</template>
