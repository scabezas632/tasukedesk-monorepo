<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue';
import { currentPage } from '../../utils/navigation';
import type { NavSection } from '../../utils/navigation';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The sub-navigation of a section (DESIGN.md, Sections and sub-navigation): one row above the page's title, with the section's name, its pages in order and what the section belongs
 * to at the end; a select with the same pages on a phone. The links mark the current page like the rail marks its item (`aria-current`); the select asks to go to the page picked
 * (`navigate`), which the layout does. A section with one page has nothing to choose from and shows nothing.
 */
const props = withDefaults(defineProps<{ section: NavSection; currentPath: string; scopeName?: string }>(), { scopeName: '' });
const emit = defineEmits<{ navigate: [path: string] }>();
const { t } = useI18n();

const current = computed(() => currentPage(props.section.pages, props.currentPath));
const label = computed(() => t(props.section.labelKey));
const options = computed(() => props.section.pages.map((page) => ({ value: page.to, label: t('shell.sectionPage', { section: label.value, page: t(page.labelKey) }) })));

/**
 * The pinned row takes the top of the window, and it wraps when its links do not fit, so what the window keeps free for a focused control follows the row's real height. The window is
 * the scroller, so this goes on the root; a row that is not pinned (a phone) reserves nothing. `--pinned-row` says the same to what a page pins under the row.
 */
const row = useTemplateRef<HTMLElement>('row');
let observer: ResizeObserver | undefined;

function reserveRoom(): void {
  const element = row.value;
  if (!element) return;
  const style = getComputedStyle(element);
  const pinned = style.position === 'sticky' ? `${String(Number.parseFloat(style.top) + element.offsetHeight)}px` : '';
  document.documentElement.style.scrollPaddingTop = pinned === '' ? '' : `calc(${pinned} + var(--space-2))`;
  document.documentElement.style.setProperty('--pinned-row', pinned);
}

onMounted(() => {
  if (!row.value || typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(reserveRoom);
  observer.observe(row.value);
  reserveRoom();
});

onBeforeUnmount(() => {
  observer?.disconnect();
  document.documentElement.style.scrollPaddingTop = '';
  document.documentElement.style.removeProperty('--pinned-row');
});
</script>


<template>
  <div
    v-if="section.pages.length > 1"
    ref="row"
    class="subnav"
    data-part="section-row"
  >
    <nav
      class="subnav__list"
      data-part="section-nav"
      :aria-label="label"
    >
      <span
        class="subnav__name"
        data-part="section-name"
      >{{ label }}</span>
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
        hide-label
        :model-value="current?.to ?? ''"
        :options="options"
        @update:model-value="emit('navigate', $event)"
      />
    </div>
    <span
      v-if="scopeName"
      class="subnav__scope"
      data-part="section-scope"
    >{{ scopeName }}</span>
  </div>
</template>

<style scoped>
/* One row on the canvas, pinned under the rail's strip (under the top bar on a small tablet): no surface, no shadow, no rule. It is an index, not tabs: nothing underlines the current
   page. Too many links for the width wrap inside the row (Verified widths: reflow without horizontal scroll), and the room it keeps at the top follows it. */
.subnav {
  position: sticky;
  top: var(--work-inset);
  z-index: 20; /* above the page, below the rail's strip */
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-5);
  /* One pixel in, so the work area's edge stays drawn beside and above it; the words still start with the title. */
  margin-block-start: 1px;
  margin-inline-start: 1px;
  padding-inline: calc(var(--space-5) - 1px) var(--space-5);
  /* Room above the links for their focus ring (3 px at 2 px offset), which would otherwise run under the strip or the top bar. */
  padding-block: var(--space-2) var(--space-1);
  background: var(--color-ground);
  border-start-start-radius: var(--radius-work);
}

.subnav__list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-3);
  min-width: 0;
}

.subnav__name {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
  color: var(--color-ink);
}

.subnav__list ul {
  display: flex;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
}

.subnav__link {
  position: relative;
  display: flex;
  align-items: center;
  min-height: var(--tap);
  padding-inline: var(--space-4) var(--space-2);
  color: var(--color-ink-muted);
  text-decoration: none;
  border-radius: var(--radius-sm);
  /* A pinned link sits inside the room the row reserves at the top, and is always in sight: reaching it must not scroll the page to clear that room. */
  scroll-margin-block-start: -100vh;
}

.subnav__link:hover {
  color: var(--color-action-text);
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
  background: var(--color-action-text);
  border-radius: 50%;
}

.subnav__scope {
  overflow: hidden;
  min-width: 0;
  margin-inline-start: auto;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subnav__select {
  display: none;
}

/* Under the rail's top bar there is no strip and no corner to follow. */
@media (max-width: 63.99rem) {
  .subnav {
    top: var(--topbar-height);
    margin: 0;
    padding-inline: var(--space-5);
    border-start-start-radius: 0;
  }
}

/* A phone: a select across the width, then what the section belongs to; the title follows. Not pinned: the top bar already takes the top of a small screen. */
@media (max-width: 47.99rem) {
  .subnav {
    position: static;
    display: block;
    padding: var(--space-4) var(--space-3) 0;
  }

  .subnav__list {
    display: none;
  }

  .subnav__select {
    display: block;
  }

  .subnav__select :deep(select) {
    field-sizing: fixed;
    align-self: stretch;
    width: 100%;
    min-height: var(--tap);
  }

  .subnav__scope {
    display: block;
    margin-block-start: var(--space-3);
    margin-inline-start: 0;
  }
}
</style>
