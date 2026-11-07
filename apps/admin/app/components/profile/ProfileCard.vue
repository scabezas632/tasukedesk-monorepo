<script setup lang="ts">
import { useId } from 'vue';

/**
 * One section of the profile page (ADR-0102 §1.2): a raised summary card with its title, its purpose line in muted ink, its own action at the head's end (`action` slot) and,
 * at its foot, the `role=status` line that says what was just saved there. Every change on the page saves at once, so the line is the card's only confirmation.
 */
defineProps<{ title: string; purpose: string; status?: string | undefined; part: string }>();
const id = useId();
</script>

<template>
  <section
    class="profile-card cfg-card"
    :aria-labelledby="id"
    :data-part="part"
  >
    <header class="profile-card__head">
      <div class="profile-card__title">
        <h2 :id="id">
          {{ title }}
        </h2>
        <p class="profile-card__purpose">
          {{ purpose }}
        </p>
      </div>
      <div
        v-if="$slots.action"
        class="profile-card__action"
      >
        <slot name="action" />
      </div>
    </header>
    <slot />
    <p
      class="profile-card__status"
      role="status"
      data-part="saved"
    >
      {{ status ?? '' }}
    </p>
  </section>
</template>

<style scoped>
.profile-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.profile-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3) var(--space-4);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.profile-card__title {
  min-width: 0;
}

.profile-card__title h2 {
  margin: 0;
}

.profile-card__purpose {
  margin: var(--space-1) 0 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.profile-card__status {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

/* Empty, the live region stays in the page (so its first words are announced) but takes no room. */
.profile-card__status:empty {
  margin-top: calc(-1 * var(--space-4));
}
</style>
