<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';

/** The head of a page inside a list of Shirase (a bulletin, a connection): the way back to the list, a line over its title, and what the screen puts at the trailing edge. */
withDefaults(defineProps<{ overline: string; title: string; to?: string; back?: string }>(), { to: '/shirase/bulletins', back: undefined });
const { t } = useI18n();
</script>

<template>
  <header class="head">
    <NuxtLink
      class="head__back"
      :to="to"
      data-part="back"
      :aria-label="back ?? t('shirase.bulletins.back')"
    >
      <UiIcon name="arrow-left" />
    </NuxtLink>
    <div class="head__words">
      <p class="head__over">
        {{ overline }}
      </p>
      <h1>{{ title }}</h1>
    </div>
    <div class="head__actions">
      <slot />
    </div>
  </header>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.head__back {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  color: var(--color-ink);
  border-radius: var(--radius-md);
}

.head__words {
  flex: 1 1 14rem;
  min-width: 0;
}

.head__words h1 {
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

.head__over {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.head__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.head__actions:empty {
  display: none;
}
</style>
