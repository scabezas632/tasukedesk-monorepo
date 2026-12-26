<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';

/**
 * A card of the indicators that asks for work, presentational: what it is, and a row per thing with the way to do it. Five rows show at first. `rows` absent: there is nothing to list yet, and
 * the slot says why. `none`: the sentence of a card with nothing to say.
 */
const SHOWN = 5;
const props = defineProps<{
  icon: IconName;
  tone: 'write' | 'improve';
  title: string;
  text: string;
  none: string;
  /** `data-part` of each row. */
  rowPart: string;
  rows?: readonly { readonly id: string; readonly title: string; readonly titleTo?: string; readonly detail: string; readonly action: { readonly label: string; readonly name: string; readonly to: string; readonly icon?: IconName } }[] | undefined;
}>();
const { t } = useI18n();
const titleId = useId();

const all = ref(false);
const shown = computed(() => (all.value ? props.rows : props.rows?.slice(0, SHOWN)));
const hidden = computed(() => (props.rows?.length ?? 0) - (shown.value?.length ?? 0));
const list = useTemplateRef<HTMLUListElement>('list');
/** The button leaves with the press: the focus goes to the first of the rows it brought. */
async function showAll(): Promise<void> {
  all.value = true;
  await nextTick();
  list.value?.children[SHOWN]?.querySelector('a')?.focus();
}
</script>

<template>
  <section
    class="ind-card"
    :aria-labelledby="titleId"
  >
    <header class="ind-card__head">
      <span
        class="ind-card__mark"
        :class="`ind-card__mark--${tone}`"
        aria-hidden="true"
      >
        <UiIcon
          :name="icon"
          :size="20"
        />
      </span>
      <div>
        <h2 :id="titleId">
          {{ title }}
        </h2>
        <p>{{ text }}</p>
      </div>
    </header>
    <div
      v-if="!rows"
      class="ind-card__rest"
    >
      <slot />
    </div>
    <p
      v-else-if="rows.length === 0"
      class="ind-card__rest ind-card__none"
    >
      {{ none }}
    </p>
    <ul
      v-else
      ref="list"
      class="ind-card__rows"
    >
      <li
        v-for="row in shown"
        :key="row.id"
        :data-part="rowPart"
      >
        <div class="ind-card__words">
          <NuxtLink
            v-if="row.titleTo"
            class="ind-card__title"
            :to="row.titleTo"
          >
            {{ row.title }}
          </NuxtLink>
          <span
            v-else
            class="ind-card__title"
          >{{ row.title }}</span>
          <span class="ind-card__detail">{{ row.detail }}</span>
        </div>
        <NuxtLink
          class="ind-card__action"
          :to="row.action.to"
          :aria-label="row.action.name"
        >
          <UiIcon
            v-if="row.action.icon"
            :name="row.action.icon"
            :size="18"
          />
          {{ row.action.label }}
        </NuxtLink>
      </li>
    </ul>
    <div
      v-if="hidden > 0"
      class="ind-card__more"
    >
      <UiButton
        variant="quiet"
        @click="showAll"
      >
        {{ t('dojo.indicators.more', { count: hidden }, hidden) }}
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
.ind-card {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.ind-card__head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4) var(--space-5);
}

.ind-card__head h2,
.ind-card__head p,
.ind-card__none {
  margin: 0;
}

.ind-card__head h2 {
  font-size: var(--text-md);
}

.ind-card__head p,
.ind-card__detail,
.ind-card__none {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.ind-card__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: var(--radius-md);
}

.ind-card__mark--write {
  color: var(--color-action-text);
  background: var(--color-selected);
}

.ind-card__mark--improve {
  color: var(--color-warning-line);
  background: var(--color-warning-bg);
}

.ind-card__rest {
  padding: var(--space-4) var(--space-5);
  border-top: 1px solid var(--color-line);
}

.ind-card__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ind-card__rows li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: 3.75rem;
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
  border-top: 1px solid var(--color-line);
}

.ind-card__words {
  display: grid;
  justify-items: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.ind-card__title {
  font-weight: 700;
}

a.ind-card__title,
.ind-card__action {
  color: var(--color-action-text);
  text-decoration: none;
}

a.ind-card__title {
  display: inline-flex;
  align-items: center;
  min-height: 1.5rem; /* a target of 24 px: the action beside it is the one of 44 */
}

a.ind-card__title:hover {
  text-decoration: underline;
}

.ind-card__action {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-width: var(--tap);
  min-height: var(--tap);
  padding: 0 var(--space-4);
  font-weight: 700;
  border-radius: var(--radius-md);
}

.ind-card__action:hover {
  background: var(--color-surface-sunken);
}

.ind-card__more {
  padding: var(--space-1) var(--space-2);
  border-top: 1px solid var(--color-line);
}
</style>
