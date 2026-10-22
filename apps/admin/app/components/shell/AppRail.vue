<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TriageSummary } from '@tasuke/sdk';
import { groupProductEntries, holdsPath, pagePath, VIEWS } from '../../utils/navigation';
import type { NavGroup, NavItem, Navigation, ProductGroupId, ProductRef, View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import ProductSwitcher from './ProductSwitcher.vue';

/**
 * The indigo rail: the torii mark, the product in use, the views of the queue, then the sections that depend on role. A section appears only with entries whose screens exist.
 * The queue views carry no counts: the API has no count to give, and the rail does not invent one. The triage queue (ADR-0018, ADR-0051) is the exception: its link shows to the agents
 * who work it (any agent with a team), with the number of tickets waiting that the API gives them. The escalations (ADR-0055) show to the agents with a queue of them: a specialist team
 * of the product, or its supervisors.
 */
const props = withDefaults(
  defineProps<{ products: readonly ProductRef[]; productId: string; view: View | undefined; agentName: string; navigation: Navigation; currentPath?: string; triage?: TriageSummary | null; triageActive?: boolean; escalations?: boolean; escalationsActive?: boolean; myEscalations?: boolean; myEscalationsActive?: boolean }>(),
  {
    currentPath: '',
    triage: null,
    triageActive: false,
    escalations: false,
    escalationsActive: false,
    myEscalations: false,
    myEscalationsActive: false,
  },
);
defineEmits<{ 'select-product': [productId: string]; logout: []; locale: [locale: string] }>();
const { t, locale, locales } = useI18n();

/**
 * The product's configuration, in its groups (DESIGN.md, Target layout). A group opens on press and is always open while it holds the current page; the only group of the section is open too,
 * as there is nothing to tell it from. What the agent opened stays open while the rail is on screen.
 */
const productGroups = computed(() => (props.navigation.product === null ? [] : groupProductEntries(props.navigation.product)));
const opened = ref<ReadonlySet<ProductGroupId>>(new Set());
/** The page the agent is on, as the entries name it (a trailing slash, a query or a fragment does not move it). */
const page = computed(() => pagePath(props.currentPath));
const holdsCurrent = (group: NavGroup): boolean => holdsPath(group.items, page.value);
const isOpen = (group: NavGroup): boolean => productGroups.value.length === 1 || holdsCurrent(group) || opened.value.has(group.id);
function toggle(group: NavGroup): void {
  if (productGroups.value.length === 1 || holdsCurrent(group)) return; // the group of the page you are on stays open
  const next = new Set(opened.value);
  if (next.has(group.id)) next.delete(group.id);
  else next.add(group.id);
  opened.value = next;
}

/**
 * An entry of the other sections with pages under it («Instalación»: General, Slack, Gmail) is a disclosure like a product group: open on press, and always open while it holds the
 * current page. A page under it is the current one only at its own address, or below it when it is not the entry's own address (General would otherwise hold Slack and Gmail too).
 */
const openedEntries = ref<ReadonlySet<string>>(new Set());
const holdsCurrentChild = (entry: NavItem): boolean => (entry.children ?? []).some((child) => isCurrentChild(entry, child));
const isCurrentChild = (entry: NavItem, child: NavItem): boolean => page.value === child.to || (child.to !== entry.to && holdsPath([child], page.value));
const isEntryOpen = (entry: NavItem): boolean => holdsCurrentChild(entry) || openedEntries.value.has(entry.id);
function toggleEntry(entry: NavItem): void {
  if (holdsCurrentChild(entry)) return; // the entry of the page you are on stays open
  const next = new Set(openedEntries.value);
  if (next.has(entry.id)) next.delete(entry.id);
  else next.add(entry.id);
  openedEntries.value = next;
}

/** The other sections that depend on role, in the order they are read; one with no entry is not shown. */
const sections = computed(() => ([
  { id: 'platform', items: props.navigation.platform },
  { id: 'directory', items: props.navigation.directory },
] as const).flatMap((section) => (section.items === null ? [] : [{ id: section.id, items: section.items }])));
const ICONS: Record<View, IconName> = { inbox: 'inbox', assigned: 'user', unassigned: 'unassigned', discarded: 'trash' };
const localeOptions = computed(() => (locales.value as ReadonlyArray<string | { code: string; name?: string }>).map((entry) => (typeof entry === 'string' ? { code: entry, name: entry } : { code: entry.code, name: entry.name ?? entry.code })));
</script>

<template>
  <div class="rail">
    <div class="rail__top">
      <NuxtLink
        class="rail__brand"
        to="/inbox"
        :aria-label="t('shell.brand')"
      >
        <img
          src="/brand/logo-mark-on-dark.webp"
          width="144"
          height="87"
          alt=""
        >
      </NuxtLink>
      <!-- SP-17: the bell of the agent's notices, beside the mark where the rail is the shell (the layout puts it in the top bar on a phone). -->
      <slot name="notifications" />
    </div>
    <ProductSwitcher
      :products="products"
      :current="productId"
      @select="$emit('select-product', $event)"
    />
    <nav
      class="rail__nav"
      :aria-label="t('shell.nav.label')"
    >
      <ul class="rail__list">
        <li
          v-for="entry in VIEWS"
          :key="entry"
        >
          <NuxtLink
            class="rail__link"
            :to="`/${entry}`"
            :aria-current="entry === view ? 'page' : undefined"
          >
            <UiIcon :name="ICONS[entry]" />
            <span>{{ t(`shell.queue.${entry}`) }}</span>
          </NuxtLink>
        </li>
        <li v-if="triage?.member">
          <NuxtLink
            class="rail__link"
            to="/triage"
            data-part="triage-link"
            :aria-current="triageActive ? 'page' : undefined"
          >
            <UiIcon name="inbox" />
            <span>{{ t('shell.triage.link') }}</span>
            <span
              v-if="triage.pending !== null && triage.pending > 0"
              class="rail__badge"
              data-part="triage-badge"
              :aria-label="t('shell.triage.pending', { count: triage.pending })"
            >{{ triage.pending }}</span>
          </NuxtLink>
        </li>
        <li v-if="escalations">
          <NuxtLink
            class="rail__link"
            to="/escalations"
            data-part="escalations-link"
            :aria-current="escalationsActive ? 'page' : undefined"
          >
            <UiIcon name="swap" />
            <span>{{ t('shell.escalations.link') }}</span>
          </NuxtLink>
        </li>
        <li v-if="myEscalations">
          <NuxtLink
            class="rail__link"
            to="/my-escalations"
            data-part="my-escalations-link"
            :aria-current="myEscalationsActive ? 'page' : undefined"
          >
            <UiIcon name="swap" />
            <span>{{ t('shell.escalations.mine') }}</span>
          </NuxtLink>
        </li>
      </ul>
      <section
        v-if="productGroups.length > 0"
        data-part="product-section"
      >
        <h2 class="rail__heading">
          {{ t('shell.product.title') }}
        </h2>
        <div
          v-for="group in productGroups"
          :key="group.id"
          class="rail__group"
          :data-part="`group-${group.id}`"
        >
          <button
            type="button"
            class="rail__group-toggle"
            :aria-expanded="isOpen(group) ? 'true' : 'false'"
            :aria-controls="`rail-group-${group.id}`"
            @click="toggle(group)"
          >
            <span class="rail__group-name">{{ t(`shell.product.groups.${group.id}`) }}</span>
            <span
              class="rail__group-count"
              data-part="group-count"
              aria-hidden="true"
            >{{ group.items.length }}</span>
            <span class="sr-only">{{ t('shell.product.groups.count', group.items.length) }}</span>
            <UiIcon
              class="rail__group-chevron"
              name="chevron-down"
              :size="16"
            />
          </button>
          <ul
            :id="`rail-group-${group.id}`"
            class="rail__list rail__list--group"
            :hidden="!isOpen(group)"
          >
            <li
              v-for="item in group.items"
              :key="item.id"
            >
              <NuxtLink
                class="rail__link"
                :to="item.to"
                :aria-current="holdsPath([item], page) ? 'page' : undefined"
              >
                <span>{{ t(item.labelKey) }}</span>
              </NuxtLink>
            </li>
          </ul>
        </div>
      </section>
      <section
        v-for="section in sections"
        :key="section.id"
        :data-part="`${section.id}-section`"
      >
        <h2 class="rail__heading">
          {{ t(`shell.${section.id}.title`) }}
        </h2>
        <ul class="rail__list">
          <li
            v-for="item in section.items"
            :key="item.id"
            :data-part="item.children === undefined ? undefined : `entry-${item.id}`"
          >
            <template v-if="item.children !== undefined">
              <button
                type="button"
                class="rail__group-toggle"
                :aria-expanded="isEntryOpen(item) ? 'true' : 'false'"
                :aria-controls="`rail-entry-${item.id}`"
                :data-current="holdsCurrentChild(item) ? 'true' : undefined"
                @click="toggleEntry(item)"
              >
                <span class="rail__group-name">{{ t(item.labelKey) }}</span>
                <UiIcon
                  class="rail__group-chevron"
                  name="chevron-down"
                  :size="16"
                />
              </button>
              <ul
                :id="`rail-entry-${item.id}`"
                class="rail__list rail__list--group"
                :hidden="!isEntryOpen(item)"
              >
                <li
                  v-for="child in item.children"
                  :key="child.id"
                >
                  <NuxtLink
                    class="rail__link"
                    :to="child.to"
                    :aria-current="isCurrentChild(item, child) ? 'page' : undefined"
                  >
                    <span>{{ t(child.labelKey) }}</span>
                  </NuxtLink>
                </li>
              </ul>
            </template>
            <NuxtLink
              v-else
              class="rail__link"
              :to="item.to"
              :aria-current="holdsPath([item], page) ? 'page' : undefined"
            >
              <span>{{ t(item.labelKey) }}</span>
            </NuxtLink>
          </li>
        </ul>
      </section>
    </nav>
    <div class="rail__foot">
      <p
        class="rail__agent"
        data-testid="agent-name"
      >{{ agentName }}</p>
      <label class="sr-only" for="rail-locale">{{ t('shell.language') }}</label>
      <select
        id="rail-locale"
        class="rail__locale"
        :value="locale"
        @change="$emit('locale', ($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="option in localeOptions"
          :key="option.code"
          :value="option.code"
        >
          {{ option.name }}
        </option>
      </select>
      <UiButton
        variant="rail"
        data-part="logout"
        @click="$emit('logout')"
      >
        <UiIcon name="logout" />
        <span>{{ t('auth.logout.action') }}</span>
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 100%;
  padding: var(--space-4) var(--space-3);
  color: var(--color-rail-ink);
  background: var(--color-rail);
  --color-focus: var(--color-focus-on-rail);
}

.rail__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.rail__brand {
  display: inline-flex;
  align-self: flex-start;
  min-height: var(--tap);
  align-items: center;
  padding-inline: var(--space-3);
  border-radius: var(--radius-md);
}

.rail__brand img {
  display: block;
  width: 3rem;
  height: auto;
}

.rail__nav {
  display: grid;
  gap: var(--space-5);
  flex: 1;
  align-content: start;
}

.rail__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.rail__link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  color: var(--color-rail-ink);
  text-decoration: none;
  border-radius: var(--radius-md);
}

.rail__link:hover {
  background: var(--color-rail-hover);
}

/* The page you are on: a lighter ground and a coral edge on the leading side. */
.rail__link[aria-current='page'] {
  font-weight: 700;
  background: var(--color-rail-current);
  box-shadow: inset 3px 0 0 var(--color-rail-edge-current);
}

/* A group of the product's configuration: its words, its count of entries and a chevron, on the rail's ground; the entries under it are indented a step. */
.rail__group-toggle {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font: inherit;
  font-weight: 600;
  color: var(--color-rail-ink);
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.rail__group-toggle:hover {
  background: var(--color-rail-hover);
}

/* An entry of the organization whose page you are on (one of the pages under it): its words in bold, the page itself marked below. */
.rail__group-toggle[data-current='true'] {
  font-weight: 700;
}

.rail__group-name {
  flex: 1;
  min-width: 0;
}

.rail__group-count {
  min-width: 1.5rem;
  font-size: var(--text-xs);
  font-weight: 700;
  text-align: center;
  color: var(--color-rail-muted);
}

.rail__group-chevron {
  flex: none;
  transition: transform var(--motion-pane) var(--ease);
}

.rail__group-toggle[aria-expanded='true'] .rail__group-chevron {
  transform: rotate(180deg);
}

.rail__list--group {
  padding-inline-start: var(--space-3);
  margin-bottom: var(--space-1);
}

.rail__list[hidden] {
  display: none;
}

.rail__heading {
  font-family: var(--font-title);
  padding: 0 var(--space-3);
  margin-bottom: var(--space-1);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-rail-muted);
}

.rail__foot {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-rail-divider);
}

.rail__agent {
  padding: 0 var(--space-3);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.rail__locale {
  color: var(--color-rail-ink);
  background: var(--color-rail-hover) var(--chevron-down-on-rail) no-repeat right 0.5rem center / 1rem;
  border: 1px solid var(--color-rail-edge);
  border-radius: var(--radius-sm);
}

.rail__locale option {
  color: var(--color-ink);
}

.rail__badge {
  margin-inline-start: auto;
  min-width: 1.5rem;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--color-rail-current);
  color: var(--color-rail-ink);
  font-size: var(--text-xs);
  font-weight: 700;
  text-align: center;
}

</style>
