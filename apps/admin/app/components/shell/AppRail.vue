<script setup lang="ts">
import { computed } from 'vue';
import type { TriageSummary } from '@tasuke/sdk';
import type { ArticleAccess } from '../../utils/article-access';
import { currentPage, currentSection, dojoEntries, holdsPath, pagePath, shiraseEntries, VIEWS } from '../../utils/navigation';
import type { DojoEntry, NavItem, NavSection, ProductRef, SectionNavigation, View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import ApplicationSwitcher from './ApplicationSwitcher.vue';
import ProductSwitcher from './ProductSwitcher.vue';
import UiAgentMark from '../ui/UiAgentMark.vue';
import { agentHueOf } from '../../utils/agent-hue';
import { PRIVACY_HOME } from '../../utils/applications';
import type { ApplicationId } from '../../utils/applications';
import { initialsOf } from '../../utils/select-marks';

/**
 * The indigo rail: the brand (the torii mark), the product in use, the views of the queue and the work entries, then the areas that depend on role (Producto, Organización: one link per section,
 * DESIGN.md, Target layout; Directorio). A section appears only with pages whose screens exist; its pages are listed on the section's own page, never here.
 * The queue views carry no counts: the API has no count to give, and the rail does not invent one. The triage queue (ADR-0018, ADR-0051) is the exception: its link shows to the agents
 * who work it (any agent with a team), with the number of tickets waiting that the API gives them. The escalations (ADR-0055) show to the agents with a queue of them: a specialist team
 * of the product, or its supervisors.
 * ADR-0170 §8: in Dojo the first list is Dojo's own pages, with nothing of the tickets: no queue, no triage or escalations. The layout gives the `navigation` of the application open: in Dojo,
 * the sections of the product and the organization that both applications use. The product and the foot are the same in both; who has the two changes between them with the brand, and
 * `keptProduct` is the product they would stay in. `dojoAccess` is what the agent may do in the product in use there: it decides which pages of Dojo they see.
 * ADR-0173 §9: Shirase has its own pages (`shiraseEntries`), under them the sections of the organization that it uses too, and no product, so nothing takes the place of the product selector.
 * `tickets` is false for who only attends the personal data requests (ADR-0191 §2): no product and nothing of the queue, and the brand leads to their page.
 * The foot holds the agent's name (their profile), the sign-out and the version; the language and the theme are set only in the agent's preferences, at /profile (ADR-0102 §1.1, amended 2026-11-13).
 * The foot stays in view: with the height for it the navigation scrolls on its own above the foot; with little height or heavy zoom everything scrolls together (DESIGN.md, Navigation).
 * `agentId` gives the agent's mark in the foot the tone of their id (ADR-0102 §2.6); without it the mark keeps the neutral tone.
 * `version` is the installed version, baked into the panel image at build time and read by the layout from `/api/version`, which only a signed-in agent can call; it closes the foot, quiet, and the sign-in page never has it.
 * It opens «Cambios recientes» (`/changelog`), what each version brought in plain words; `versionNews` adds «Nuevo» while there is a release the agent has not seen there.
 */
const props = withDefaults(
  defineProps<{ application?: ApplicationId; tickets?: boolean; applications?: readonly ApplicationId[]; dojoAccess?: ArticleAccess | undefined; keptProduct?: string | undefined; products: readonly ProductRef[]; productId: string; view: View | undefined; agentName: string; agentAvatar?: string | undefined; agentId?: string | undefined; navigation: SectionNavigation; currentPath?: string; triage?: TriageSummary | null; triageActive?: boolean; escalations?: boolean; escalationsActive?: boolean; myEscalations?: boolean; myEscalationsTo?: string; myEscalationsActive?: boolean; version?: string | undefined; versionNews?: boolean; publishes?: boolean }>(),
  {
    application: 'desk',
    tickets: true,
    applications: () => [],
    dojoAccess: undefined,
    keptProduct: undefined,
    currentPath: '',
    triage: null,
    triageActive: false,
    escalations: false,
    escalationsActive: false,
    myEscalations: false,
    myEscalationsTo: '/my-escalations',
    myEscalationsActive: false,
    versionNews: false,
  },
);
defineEmits<{ 'select-product': [productId: string]; logout: [] }>();
const { t } = useI18n();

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
const shiraseMenu = computed(() => shiraseEntries(props.publishes));
const dojoMenu = computed(() => dojoEntries(props.dojoAccess));
const DOJO_ICONS: Record<DojoEntry['id'], IconName> = { articles: 'note', courses: 'ordered-list', paths: 'route', indicators: 'chart', settings: 'sliders' };
/** Where the brand leads in each application, and what it says. */
const BRAND: Record<ApplicationId, { to: string; labelKey: string }> = {
  desk: { to: '/inbox', labelKey: 'shell.brand' },
  dojo: { to: '/dojo', labelKey: 'shell.dojo.brand' },
  shirase: { to: '/shirase/bulletins', labelKey: 'shirase.nav.brand' },
};
const brand = computed(() => (props.application === 'desk' && !props.tickets ? { to: PRIVACY_HOME, labelKey: 'shell.privacyBrand' } : BRAND[props.application]));
const ICONS: Record<View, IconName> = { inbox: 'inbox', assigned: 'user', unassigned: 'unassigned', discarded: 'trash' };
</script>

<template>
  <div class="rail">
    <div class="rail__top">
      <ApplicationSwitcher
        :applications="applications"
        :current="application"
        :product="keptProduct"
      >
        <NuxtLink
          class="rail__brand"
          :to="brand.to"
          :aria-label="t(brand.labelKey)"
        >
          <img
            src="/brand/logo-mark-on-dark.webp"
            width="144"
            height="87"
            alt=""
          >
        </NuxtLink>
      </ApplicationSwitcher>
      <!-- SP-17: the bell of the agent's notices, beside the mark where the rail is the shell (the layout puts it in the top bar on a phone). -->
      <slot name="notifications" />
    </div>
    <!-- Dojo names only its own products: while they are being read there is nothing to name yet. -->
    <ProductSwitcher
      v-if="(application === 'desk' && tickets) || (application === 'dojo' && products.length > 0)"
      :products="products"
      :current="productId"
      @select="$emit('select-product', $event)"
    />
    <nav
      class="rail__nav"
      :aria-label="t('shell.nav.label')"
    >
      <ul
        v-if="application === 'dojo'"
        class="rail__list"
      >
        <li
          v-for="entry in dojoMenu"
          :key="entry.id"
        >
          <NuxtLink
            class="rail__link"
            :to="entry.to"
            :data-part="`dojo-${entry.id}`"
            :aria-current="currentPage(dojoMenu, page)?.id === entry.id ? 'page' : undefined"
          >
            <UiIcon :name="DOJO_ICONS[entry.id]" />
            <span>{{ t(entry.labelKey) }}</span>
          </NuxtLink>
        </li>
      </ul>
      <ul
        v-else-if="application === 'shirase'"
        class="rail__list"
      >
        <li
          v-for="entry in shiraseMenu"
          :key="entry.id"
        >
          <NuxtLink
            class="rail__link"
            :to="entry.to"
            :data-part="`shirase-${entry.id}`"
            :aria-current="currentPage(shiraseMenu, page)?.id === entry.id ? 'page' : undefined"
          >
            <UiIcon :name="entry.icon" />
            <span>{{ t(entry.labelKey) }}</span>
          </NuxtLink>
        </li>
      </ul>
      <ul
        v-else-if="tickets"
        class="rail__list"
      >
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
            :to="myEscalationsTo"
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
      <UiButton
        variant="rail"
        data-part="logout"
        @click="$emit('logout')"
      >
        <UiIcon name="logout" />
        <span>{{ t('auth.logout.action') }}</span>
      </UiButton>
      <NuxtLink
        v-if="version"
        class="rail__version"
        to="/changelog"
        data-part="version"
        :aria-label="t(versionNews ? 'shell.versionLinkNew' : 'shell.versionLink', { version })"
        :aria-current="page === '/changelog' ? 'page' : undefined"
      >
        {{ t('shell.version', { version }) }}
        <span
          v-if="versionNews"
          class="rail__new"
          data-part="version-new"
        >{{ t('shell.versionNew') }}</span>
      </NuxtLink>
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

/* No gap: the application switcher and the bell share a rail of 200 px. */
.rail__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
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

/* Quiet like a caption, but a link: it opens «Cambios recientes». A 24 px target keeps the foot short. */
.rail__version {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  min-height: 1.5rem;
  padding-inline: var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-rail-muted);
  text-decoration: none;
  border-radius: var(--radius-sm);
}

.rail__version:hover,
.rail__version[aria-current='page'] {
  color: var(--color-rail-ink);
  text-decoration: underline;
}

/* «Nuevo»: a word, not only a color, in the coral of the current page's edge. */
.rail__new {
  margin-inline-start: var(--space-2);
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--color-rail-edge-current);
  color: var(--color-rail);
  font-weight: 700;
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
