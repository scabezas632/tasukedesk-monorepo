<script setup lang="ts">
import { computed } from 'vue';
import { currentPage } from '../../utils/navigation';
import type { NavSection } from '../../utils/navigation';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The sub-navigation of a section (DESIGN.md, Target layout): its pages, in order, as a list beside the content on a tablet or a desktop and as a select above it on a phone. The
 * list marks the current page like the rail marks its item (`aria-current`); the select asks to go to the page picked (`navigate`), which the layout does. A section with one
 * page has nothing to choose from and shows nothing.
 */
const props = defineProps<{ section: NavSection; currentPath: string }>();
const emit = defineEmits<{ navigate: [path: string] }>();
const { t } = useI18n();

const current = computed(() => currentPage(props.section.pages, props.currentPath));
const label = computed(() => t(props.section.labelKey));
const options = computed(() => props.section.pages.map((page) => ({ value: page.to, label: t(page.labelKey) })));
</script>


<template>
  <div
    v-if="section.pages.length > 1"
    class="subnav"
  >
    <nav
      class="subnav__list"
      data-part="section-nav"
      :aria-label="label"
    >
      <h2 class="subnav__title">
        {{ label }}
      </h2>
      <ul>
        <li
          v-for="page in section.pages"
          :key="page.id"
        >
          <NuxtLink
            class="subnav__link"
            :to="page.to"
            :aria-current="current?.id === page.id ? 'page' : undefined"
          >
            {{ t(page.labelKey) }}
          </NuxtLink>
        </li>
      </ul>
    </nav>
    <div
      class="subnav__select"
      data-part="section-select"
    >
      <UiSelect
        :label="label"
        :model-value="current?.to ?? ''"
        :options="options"
        @update:model-value="emit('navigate', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
/* Beside the content, an index with no boxes: the section's name as a title, then its pages as a quiet typeset list in muted ink; the current page is bold ink with an
   action-indigo dot ahead of it. */
.subnav__list {
  display: grid;
  gap: var(--space-3);
  position: sticky;
  top: calc(var(--work-inset) + var(--space-5));
}

.subnav__title {
  margin: 0;
  padding-inline-start: var(--space-4);
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
  color: var(--color-ink);
  text-wrap: balance;
}

.subnav__list ul {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.subnav__link {
  position: relative;
  display: flex;
  align-items: center;
  min-height: var(--control-height);
  padding-inline: var(--space-4) var(--space-2);
  color: var(--color-ink-muted);
  text-decoration: none;
  border-radius: var(--radius-sm);
}

.subnav__link:hover {
  color: var(--color-action);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.subnav__link[aria-current='page'] {
  font-weight: 700;
  color: var(--color-ink);
}

.subnav__link[aria-current='page']::before {
  position: absolute;
  inset-inline-start: var(--space-1);
  width: 6px;
  height: 6px;
  content: '';
  background: var(--color-action);
  border-radius: 50%;
}

.subnav__select {
  display: none;
}

/* A phone: the pages are a select above the content, the list goes. */
@media (max-width: 47.99rem) {
  .subnav__list {
    display: none;
  }

  .subnav__select {
    display: block;
  }
}
</style>
