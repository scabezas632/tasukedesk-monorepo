<script setup lang="ts">
import { computed } from 'vue';
import type { FirstSteps } from '@tasuke/sdk';
import { pendingSteps } from '../../utils/installation';

/** SP-13d: the card the shell shows the administrator of a claimed installation while the first steps are neither done nor dismissed; the steps are on their page. */
const props = defineProps<{ steps: FirstSteps }>();
const { t } = useI18n();
const count = computed(() => pendingSteps(props.steps));
</script>

<template>
  <aside
    v-if="!steps.dismissed && count > 0"
    class="card"
    aria-labelledby="first-steps-card"
    data-part="first-steps-card"
  >
    <div>
      <h2 id="first-steps-card">
        {{ t('firstSteps.card.title') }}
      </h2>
      <p>{{ t('firstSteps.card.text', { count }, count) }}</p>
    </div>
    <NuxtLink
      class="card__link"
      to="/platform/first-steps"
    >
      {{ t('firstSteps.card.open') }}
    </NuxtLink>
  </aside>
</template>

<style scoped>
.card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: var(--space-3) var(--space-4) 0;
  padding: var(--space-3) var(--space-4);
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.card h2 {
  font-size: var(--text-md);
}

.card__link {
  font-weight: 700;
  color: var(--color-ink);
}
</style>
