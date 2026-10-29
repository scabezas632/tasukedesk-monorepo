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
      <p
        class="subnav__heading"
        aria-hidden="true"
      >
        {{ label }}
      </p>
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
/* Beside the content: the section's words in muted label caps, then its pages as quiet links on the canvas; the current one is the white surface the page sits on, in bold ink. */
.subnav__list {
  display: grid;
  gap: var(--space-2);
  position: sticky;
  top: calc(var(--work-inset) + var(--space-5));
}

.subnav__heading {
  padding: 0 var(--space-3);
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.subnav__list ul {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.subnav__link {
  display: flex;
  align-items: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  color: var(--color-action);
  text-decoration: none;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
}

.subnav__link:hover {
  background: var(--color-surface-sunken);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.subnav__link[aria-current='page'] {
  font-weight: 700;
  color: var(--color-ink);
  background: var(--color-surface);
  border-color: var(--color-line-tint);
}

.subnav__link[aria-current='page']:hover {
  text-decoration: none;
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
