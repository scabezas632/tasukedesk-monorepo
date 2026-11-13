<script setup lang="ts">
import { computed } from 'vue';
import type { TriageSummary } from '@tasuke/sdk';
import { currentSection, holdsPath, pagePath, VIEWS } from '../../utils/navigation';
import type { NavItem, NavSection, ProductRef, SectionNavigation, View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import type { ThemePreference } from '../../utils/theme-preference';
import ProductSwitcher from './ProductSwitcher.vue';
import ThemeSelect from './ThemeSelect.vue';
import UiAgentMark from '../ui/UiAgentMark.vue';
import { agentHueOf } from '../../utils/agent-hue';
import { initialsOf } from '../../utils/select-marks';

/**
 * The indigo rail: the torii mark, the product in use, the views of the queue and the work entries, then the areas that depend on role (Producto, Organización: one link per section,
 * DESIGN.md, Target layout; Directorio). A section appears only with pages whose screens exist; its pages are listed on the section's own page, never here.
 * The queue views carry no counts: the API has no count to give, and the rail does not invent one. The triage queue (ADR-0018, ADR-0051) is the exception: its link shows to the agents
 * who work it (any agent with a team), with the number of tickets waiting that the API gives them. The escalations (ADR-0055) show to the agents with a queue of them: a specialist team
 * of the product, or its supervisors.
 * The foot stays in view: with the height for it the navigation scrolls on its own above the foot; with little height or heavy zoom everything scrolls together (DESIGN.md, Navigation).
 * `agentId` gives the agent's mark in the foot the tone of their id (ADR-0102 §2.6); without it the mark keeps the neutral tone.
 * `version` is the installed version, baked into the panel image at build time; it closes the foot, quiet, and only signed-in agents see it (the sign-in page never shows it).
 */
const props = withDefaults(
  defineProps<{ products: readonly ProductRef[]; productId: string; view: View | undefined; agentName: string; agentAvatar?: string | undefined; agentId?: string | undefined; navigation: SectionNavigation; currentPath?: string; triage?: TriageSummary | null; triageActive?: boolean; escalations?: boolean; escalationsActive?: boolean; myEscalations?: boolean; myEscalationsActive?: boolean; themePreference?: ThemePreference; version?: string | undefined }>(),
  {
    currentPath: '',
    themePreference: 'system',
    triage: null,
    triageActive: false,
    escalations: false,
    escalationsActive: false,
    myEscalations: false,
    myEscalationsActive: false,
  },
);
defineEmits<{ 'select-product': [productId: string]; logout: []; locale: [locale: string]; theme: [preference: ThemePreference] }>();
const { t, locale, locales } = useI18n();

/** The page the agent is on, as the entries name it (a trailing slash, a query or a fragment does not move it). */
const page = computed(() => pagePath(props.currentPath));
/** The section the agent is in: the one entry of the rail that is current while they move between its pages. */
const current = computed(() => currentSection([...(props.navigation.product ?? []), ...(props.navigation.platform ?? [])], page.value));

/** The areas that depend on role, in the order they are read; one with nothing for this agent is not shown. Producto and Organización list sections, Directorio its pages. */
const areas = computed(() =>
  ([
    { id: 'product', links: props.navigation.product },
    { id: 'platform', links: props.navigation.platform },
    { id: 'directory', links: props.navigation.directory },
  ] as const).flatMap((area) => (area.links === null ? [] : [{ id: area.id, links: area.links }])),
);
const isCurrent = (link: NavItem | NavSection): boolean => ('pages' in link ? current.value?.id === link.id : holdsPath([link], page.value));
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
            <UiIcon name="funnel" />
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
            <UiIcon name="swap-user" />
            <span>{{ t('shell.escalations.mine') }}</span>
          </NuxtLink>
        </li>
        <li
          v-for="entry in navigation.work ?? []"
          :key="entry.id"
        >
          <NuxtLink
            class="rail__link"
            :to="entry.to"
            :data-part="`work-${entry.id}`"
            :aria-current="holdsPath([entry], page) ? 'page' : undefined"
          >
            <UiIcon name="search" />
            <span>{{ t(entry.labelKey) }}</span>
          </NuxtLink>
        </li>
      </ul>
      <section
        v-for="area in areas"
        :key="area.id"
        :data-part="`${area.id}-section`"
      >
        <h2 class="rail__heading">
          {{ t(`shell.${area.id}.title`) }}
        </h2>
        <ul class="rail__list">
          <li
            v-for="link in area.links"
            :key="link.id"
          >
            <NuxtLink
              class="rail__link"
              :to="link.to"
              :aria-current="isCurrent(link) ? 'page' : undefined"
            >
              <span>{{ t(link.labelKey) }}</span>
            </NuxtLink>
          </li>
        </ul>
      </section>
    </nav>
    <div class="rail__foot">
      <!-- ADR-0102 §1.1: the agent's name opens their profile; the mark beside it is decoration (the name is in words). -->
      <NuxtLink
        class="rail__link rail__agent"
        to="/profile"
        data-part="profile-link"
        :aria-current="currentPath === '/profile' ? 'page' : undefined"
      >
        <UiAgentMark
          :initials="initialsOf(agentName)"
          :src="agentAvatar"
          :hue="agentId === undefined ? undefined : agentHueOf(agentId)"
        />
        <span data-testid="agent-name">{{ agentName }}</span>
      </NuxtLink>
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
      <ThemeSelect
        on-rail
        :model-value="themePreference"
        @update:model-value="$emit('theme', $event)"
      />
      <UiButton
        variant="rail"
        data-part="logout"
        @click="$emit('logout')"
      >
        <UiIcon name="logout" />
        <span>{{ t('auth.logout.action') }}</span>
      </UiButton>
      <p
        v-if="version"
        class="rail__version"
        data-part="version"
      >
        {{ t('shell.version', { version }) }}
      </p>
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

/*
 * With the height for it, the foot is pinned and the navigation is the one thing that scrolls. Its links are what the keyboard reaches and scrolls it by, so it needs no tab stop of its own.
 * Below this height (37.5rem, about 600 px, reached too at 200 % zoom) nothing here applies: the rail's own scroller takes everything, so the foot never covers the links (WCAG 1.4.10).
 * The shell's rail is 100vh tall, more than the visible height under a phone's browser bar, and it no longer scrolls here to reveal the foot: hence the cap in dvh.
 */
@media (min-height: 37.51rem) {
  .rail {
    height: 100%;
    min-height: 0;
    max-height: 100dvh;
  }

  /* Reaches the edges of the rail, so the scroller clips neither the links' focus ring (5 px outside them) nor their rounded ends. */
  .rail__nav {
    min-height: 0;
    margin: calc(var(--space-2) * -1) calc(var(--space-3) * -1);
    padding: var(--space-2) var(--space-3);
    overflow-y: auto;
    scroll-padding-block: var(--space-2);
    scrollbar-width: thin; /* not inherited, unlike the colour, which comes from the shell's rail */
  }

  /* The same thumb as the shell's rail, where only the WebKit scrollbar is styled (Safari). */
  .rail__nav::-webkit-scrollbar {
    width: 6px;
  }

  .rail__nav::-webkit-scrollbar-track {
    background: transparent;
  }

  .rail__nav::-webkit-scrollbar-thumb {
    background: var(--color-rail-hover);
    border-radius: var(--radius-sm);
  }

  .rail__nav:hover::-webkit-scrollbar-thumb,
  .rail__nav:focus-within::-webkit-scrollbar-thumb {
    background: var(--color-rail-divider);
  }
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

.rail__version {
  margin: 0;
  padding-inline: var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-rail-muted);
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
