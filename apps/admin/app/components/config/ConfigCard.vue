<script setup lang="ts">
import { useId } from 'vue';
import UiStateTag from '../ui/UiStateTag.vue';
import type { ConfigState } from '../ui/UiStateTag.vue';

/**
 * A summary card of a configuration screen (DESIGN.md, Target layout): a raised surface headed by its title and one purpose line in muted ink, its state tag at the head's trailing edge
 * (the Word-And-Mark State Rule); `stateLabel` names that state as the screen does («Abierta»). What it holds comes in the default slot; its own action goes in a `.cfg-card__foot` there, never the screen's main action.
 */
defineProps<{ title: string; purpose: string; state?: ConfigState; stateLabel?: string }>();
const headingId = `card-${useId()}`;
</script>

<template>
  <section
    class="cfg-card config-card"
    :aria-labelledby="headingId"
  >
    <header class="config-card__head">
      <div class="config-card__heading">
        <h2 :id="headingId">
          {{ title }}
        </h2>
        <p
          class="config-card__purpose"
          data-part="card-purpose"
        >
          {{ purpose }}
        </p>
      </div>
      <UiStateTag
        v-if="state"
        :state="state"
        :label="stateLabel"
      />
    </header>
    <slot />
  </section>
</template>

<style scoped>
.config-card {
  display: grid;
  gap: var(--space-4);
}

/*
 * The card reaches the edge of the page; what it holds keeps a form's width (`--config-card-measure`, which a form may narrow). Its foot, under a line, runs the width of the card, also when it
 * closes a form: whatever wraps the foot runs the card's width too, and the rest of it keeps the measure. No weight of its own (`:where`), so a limit a panel gives one of its parts wins.
 */
:where(.config-card) > :slotted(:where(:not(.cfg-card__foot, :has(.cfg-card__foot)))),
:where(.config-card) :deep(:where(:has(.cfg-card__foot) > :not(.cfg-card__foot, :has(.cfg-card__foot)))) {
  max-width: var(--config-card-measure, 48rem);
}

.config-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.config-card__heading {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.config-card__heading h2 {
  font-size: var(--text-lg);
}

.config-card__purpose {
  max-width: 60ch;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
