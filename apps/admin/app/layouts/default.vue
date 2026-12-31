<script setup lang="ts">
import { computed, provide, ref, toRef, useTemplateRef, watch } from 'vue';
import type { LocationQueryRaw } from 'vue-router';
import UiIcon from '../components/ui/UiIcon.vue';
import ShellAlerts from '../components/shell/ShellAlerts.vue';
import FirstStepsCard from '../components/installation/FirstStepsCard.vue';
import { followAgentPreferences } from '../composables/useAgentPreferences';
import { followOrganizationTasu } from '../composables/usePanelTasu';
import { trackAgent } from '../utils/agent-data';
import { escalationRailEntries, helpDeskTeams, queueTeams } from '../utils/escalations';
import { redirectToLogin } from '../utils/login-redirect';
import { leavePanel } from '../utils/logout';
import AppRail from '../components/shell/AppRail.vue';
import SectionNav from '../components/shell/SectionNav.vue';
import { followProducts } from '../composables/useDojo';
import { PANEL_APPLICATION, staysInProduct } from '../utils/applications';
import { mayPublish } from '../utils/bulletins';
import { currentSection, onlyPrivacy, SECTION_ROW_SHOWN, sharedSections } from '../utils/navigation';
import type { ProductRef } from '../utils/navigation';
import ApplicationSwitcher from '../components/shell/ApplicationSwitcher.vue';
import NotificationBellContainer from '../components/shell/NotificationBellContainer.vue';
import { listAvatarOf } from '../utils/agent-avatar';
import ChangelogAnnouncement from '../components/changelog/ChangelogAnnouncement.vue';
import { useChangelogNotice } from '../composables/useChangelogNotice';

const { t, locale } = useI18n();
// ADR-0102 §5.1: the API's preferences drive the panel; the agent sets them, language and theme included, at /profile (§1.1).
followAgentPreferences();
const route = useRoute();
const api = useApi();
/** The installed version for the foot of the rail, from the BFF (signed-in agents only). Read lazily, without holding the page; a failure shows no version. */
const { data: versionInfo } = useFetch<{ version: string }>('/api/version', { key: 'panel-version', $fetch: api, lazy: true });
const version = computed(() => versionInfo.value?.version);
const { fetch: refreshSession } = useUserSession();
const { me, products, agent, productList, productId, navigation, view, selectProduct } = useWorkspace();
followOrganizationTasu(agent);
// ADR-0170 §8: Desk and Dojo, each with its menu and its products over the same product in use; Shirase has a menu and no product (ADR-0173 §1). The configuration that others share with Desk is read in the one that was open.
const { applications, application, detour, remember } = usePanelApplication();
remember();
provide(PANEL_APPLICATION, application);
const dojo = useDojo();
followProducts(products.data, dojo.catalog);
followDetour(computed(() => detour.value ?? dojo.detour.value), (to) => navigateTo(to, { replace: true }));
const inDojo = computed(() => application.value === 'dojo');
const inShirase = computed(() => application.value === 'shirase');
const shownNavigation = computed(() => (inShirase.value ? sharedSections('shirase', agent.value) : inDojo.value ? dojo.navigation.value : navigation.value));
const shownProducts = computed<readonly ProductRef[]>(() => (inShirase.value ? [] : inDojo.value ? dojo.products.value : productList.value));
const shownProductId = computed(() => (inShirase.value ? undefined : inDojo.value ? dojo.productId.value : productId.value));
const triage = useTriageSummary();
const { directory } = useDirectory();
/** ADR-0055: the escalation queue is in the rail of whoever has one in the product in use (a specialist team, or a supervisor of the product). */
const hasEscalationQueue = computed(() => agent.value !== undefined && queueTeams(agent.value, productId.value, directory.value.teams).length > 0);
/** ADR-0056 §5: «Mis derivaciones» is in the rail of whoever works the product's help desk. */
const hasHelpDesk = computed(() => agent.value !== undefined && helpDeskTeams(agent.value, productId.value, directory.value.teams).length > 0);
/** ADR-0134 §2: «Derivaciones» and «Mis derivaciones», which for an agent outside the help desk is their queue filtered to what they hold. */
const railEscalations = computed(() => escalationRailEntries({ path: route.path, query: route.query, hasQueue: hasEscalationQueue.value, hasHelpDesk: hasHelpDesk.value }));
// SP-13d: the first steps of a claimed self-hosted installation, for its administrator, everywhere but on their own page.
const { steps: firstSteps } = useFirstSteps();
refreshFirstStepsOnNavigation(toRef(() => route.path), firstSteps);
// ADR-0074 §2: a link that names its product (`?product=`, from the Slack Home) opens in it when the agent has it; the parameter is then dropped.
const router = useRouter();
// Client-only, after mount (R3 review): nothing is selected nor navigated while the layout is set up.
selectProductFromAddressOnClient(
  toRef(() => route.query),
  computed(() => products.data.value?.items),
  { select: selectProduct, replaceQuery: replaceQueryOf({ replace: (to) => router.replace({ ...to, query: to.query as LocationQueryRaw }) }, route) },
);

/** The product chosen in the rail: a ticket or an escalation open then goes back to its list first, and a list drops the filters of the product left behind (`switchProduct`). */
const chooseProduct = (id: string): Promise<void> => switchProduct(id, shownProductId.value, route, { select: selectProduct, navigate: (to) => router.push(to), replace: (to) => router.replace(to) });

// Another agent in this window (or none) means the data of the one before must go. When another agent shows up, who they are goes with it (it is keyed data too), so it is read again.
const agentTracker = trackAgent(forgetAgentData, () => refreshNuxtData());
watch(() => agent.value?.id, (id) => agentTracker.seen(id), { immediate: true });

const menuOpen = ref(false);
/** The drawer slides only once the user has used it: crossing the breakpoint (a rotated tablet) must not animate the rail out of view, which showed it half open. */
const railAnimated = ref(false);
watch(menuOpen, () => (railAnimated.value = true));
const menuButton = useTemplateRef<HTMLButtonElement>('menuButton');
watch(() => route.fullPath, () => (menuOpen.value = false));

function closeMenu(): void {
  menuOpen.value = false;
  menuButton.value?.focus();
}

const logoutFailed = ref(false);
async function logout(): Promise<void> {
  logoutFailed.value = false;
  const result = await leavePanel({ api, forgetAgentData, refreshSession, navigate: (path) => (path === '/login' ? redirectToLogin(navigateTo) : navigateTo(path)), currentPath: () => route.path });
  if (result === 'stayed') logoutFailed.value = true; // still signed in: say so
}

const workspaceError = computed<unknown>(() => me.error.value ?? products.error.value);
const retryWorkspace = (): Promise<unknown> => Promise.all([me.refresh(), products.refresh()]);

/** SP-17: one bell at a time, where the shell's chrome is: the top bar on a phone or small tablet, the rail beside the mark elsewhere. */
const compact = useMediaQuery('(max-width: 63.99rem)');

/** DESIGN.md, Sections and sub-navigation: the page of a section with more than one page carries a row of the section's pages above its title (a select on a phone). */
const section = computed(() => {
  const found = currentSection([...(shownNavigation.value.product ?? []), ...(shownNavigation.value.platform ?? [])], route.path);
  return found !== undefined && found.pages.length > 1 ? found : undefined;
});

const currentProductName = computed(() => shownProducts.value.find((product) => product.id === shownProductId.value)?.name ?? '');
/**
 * ADR-0170 §8: the product the switcher of applications says the agent stays in; none when they would not. Shirase shows no product: the one that was open is kept (ADR-0173 §1), Desk's,
 * or Dojo's for who has no Desk (known once Dojo read its products).
 */
const keptProduct = computed(() => {
  const id = inShirase.value ? (productId.value ?? dojo.productId.value) : shownProductId.value;
  if (!staysInProduct({ me: agent.value, from: application.value, productId: id, deskProductId: productId.value })) return undefined;
  return [...(inDojo.value ? dojo.products.value : productList.value), ...dojo.products.value].find((product) => product.id === id)?.name;
});
/** What the row names at its end: the product, or the organization for a section of the organization, which is about no product. */
const sectionScope = computed(() => (shownNavigation.value.platform?.some((entry) => entry.id === section.value?.id) === true ? t('shell.platform.title') : currentProductName.value));
provide(SECTION_ROW_SHOWN, computed(() => section.value !== undefined));
/**
 * «Cambios recientes»: «Nuevo» at the version in the rail while the newest release is one the agent has not seen, and the announcement of a release marked `announce`, opened once
 * for each agent when the panel loads (never over «Cambios recientes» itself). Closing it keeps that release as seen; «Ver todos los cambios» goes on to the page.
 */
const changelogNotice = useChangelogNotice({ agentId: () => agent.value?.id, path: () => route.path });
const announcement = changelogNotice.announcement;
function closeAnnouncement(): void {
  if (announcement.value !== null) changelogNotice.markSeen(announcement.value.version);
}
function openChangelog(): void {
  closeAnnouncement();
  void navigateTo('/changelog');
}
</script>

<template>
  <div
    class="shell"
    @keydown.esc="menuOpen && closeMenu()"
  >
    <a
      class="skip"
      href="#main"
    >{{ t('shell.skip') }}</a>
    <header class="topbar">
      <button
        ref="menuButton"
        class="topbar__menu"
        type="button"
        aria-controls="rail"
        :aria-expanded="menuOpen ? 'true' : 'false'"
        :aria-label="t('shell.menu')"
        @click="menuOpen = !menuOpen"
      >
        <UiIcon name="menu" />
      </button>
      <ApplicationSwitcher
        v-if="compact && applications.length > 1"
        class="topbar__apps"
        bar
        :applications="applications"
        :current="application"
        :product="keptProduct"
      />
      <span
        class="topbar__product"
        :title="currentProductName"
      >{{ currentProductName }}</span>
      <NotificationBellContainer
        v-if="compact && agent"
        class="topbar__bell"
        align="end"
      />
    </header>
    <aside
      id="rail"
      class="shell__rail"
      :class="{ 'shell__rail--open': menuOpen, 'shell__rail--animated': railAnimated }"
    >
      <AppRail
        :application="application"
        :tickets="agent === undefined || !onlyPrivacy(agent)"
        :applications="compact ? [] : applications"
        :kept-product="keptProduct"
        :dojo-access="dojo.product.value?.access"
        :publishes="agent !== undefined && mayPublish(agent)"
        :products="shownProducts"
        :product-id="shownProductId ?? ''"
        :view="view"
        :agent-name="agent?.displayName ?? ''"
        :agent-avatar="agent === undefined ? undefined : listAvatarOf(agent)"
        :agent-id="agent?.id"
        :navigation="shownNavigation"
        :current-path="route.path"
        :triage="triage.data.value ?? null"
        :triage-active="route.path.startsWith('/triage')"
        :escalations="railEscalations.escalations"
        :escalations-active="railEscalations.escalationsActive"
        :my-escalations="railEscalations.myEscalations"
        :my-escalations-to="railEscalations.myEscalationsTo"
        :my-escalations-active="railEscalations.myEscalationsActive"
        :version="version"
        :version-news="changelogNotice.unseen.value"
        @select-product="chooseProduct"
        @logout="logout"
      >
        <template #notifications>
          <NotificationBellContainer v-if="!compact && agent" />
        </template>
      </AppRail>
    </aside>
    <div
      v-if="menuOpen"
      class="shell__scrim"
      aria-hidden="true"
      @click="closeMenu"
    />
    <main
      id="main"
      class="shell__main"
      tabindex="-1"
    >
      <ShellAlerts
        :workspace-error="workspaceError"
        :logout-failed="logoutFailed"
        @retry="retryWorkspace"
      />
      <FirstStepsCard
        v-if="!inDojo && !inShirase && firstSteps.data.value && route.path !== '/platform/first-steps'"
        :steps="firstSteps.data.value"
      />
      <SectionNav
        v-if="section"
        :section="section"
        :current-path="route.path"
        :scope-name="sectionScope"
        @navigate="(path: string) => navigateTo(path)"
      />
      <slot />
    </main>
    <ChangelogAnnouncement
      :release="announcement"
      :locale="locale"
      @close="closeAnnouncement"
      @open-changelog="openChangelog"
    />
  </div>
</template>

<style scoped>
.shell {
  --topbar-height: 3.5rem;
  display: grid;
  grid-template-columns: var(--rail-width) minmax(0, 1fr);
  min-height: 100vh;
  background: var(--color-rail); /* the rail is the back layer: it shows in the corner where the work area tucks under it */
}

/* The rail is a stacking context of its own (sticky), painted before the main column: it is lifted above the page (the layer of the shell's chrome, the top bar's on a phone),
   so that what opens from it over the page (the bell's list) is not painted under the page's positioned content. */
.shell__rail {
  position: sticky;
  top: 0;
  z-index: 30;
  height: 100vh;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--color-rail-hover) transparent;
}

/* The rail's scrollbar is a faint thin thumb on the rail itself, a little clearer while the pointer or the focus is in the rail: the page's scrollbar colour is for the light canvas. */
.shell__rail:hover,
.shell__rail:focus-within {
  scrollbar-color: var(--color-rail-divider) transparent;
}

/* The same where only the WebKit scrollbar is styled (Safari); a browser that knows `scrollbar-color` ignores these. */
.shell__rail::-webkit-scrollbar {
  width: 6px;
}

.shell__rail::-webkit-scrollbar-track {
  background: transparent;
}

.shell__rail::-webkit-scrollbar-thumb {
  background: var(--color-rail-hover);
  border-radius: var(--radius-sm);
}

.shell__rail:hover::-webkit-scrollbar-thumb,
.shell__rail:focus-within::-webkit-scrollbar-thumb {
  background: var(--color-rail-divider);
}

/* Every screen of the panel lies on the plain canvas, tucked under the rail with a large rounded corner; its sections, tables and cards are white raised surfaces on it (DESIGN.md, the Plain Canvas Rule). */
.shell__main {
  min-width: 0;
  margin-top: var(--work-inset);
  background: var(--color-ground);
  border-start-start-radius: var(--radius-work);
  box-shadow: inset 1px 1px 0 var(--color-work-edge);
  outline: none;
}

/* The rail runs on as a thin strip across the top of the work area and stays there while the page scrolls under it, so the work area always reads as tucked under the rail. */
.shell::before {
  content: '';
  position: fixed;
  inset-block-start: 0;
  inset-inline: var(--rail-width) 0;
  z-index: 25;
  height: var(--work-inset);
  background: var(--color-rail);
  pointer-events: none;
}

.topbar {
  display: none;
}

.skip {
  position: absolute;
  inset-inline-start: var(--space-2);
  top: -4rem;
  z-index: 60;
  padding: var(--space-2) var(--space-3);
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.skip:focus {
  top: var(--space-2);
}

/* Phones and small tablets: a top bar and a drawer. */
@media (max-width: 63.99rem) {
  .shell {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    background: var(--color-ground);
  }

  /* Under the phone's top bar the canvas is square and meets the bar: the bar is a bar, not a rail to tuck under. */
  .shell__main {
    margin-top: 0;
    border-start-start-radius: 0;
    box-shadow: none;
  }

  .shell::before {
    display: none;
  }

  .topbar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    position: sticky;
    top: 0;
    z-index: 30;
    min-height: var(--topbar-height);
    padding-inline: var(--space-2);
    color: var(--color-rail-ink);
    background: var(--color-rail);
    --color-focus: var(--color-focus-on-rail);
  }

  .topbar__menu {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    cursor: pointer;
  }

  .topbar__bell {
    margin-inline-start: auto;
  }

  .topbar__apps {
    flex: none;
  }

  /* Beside the switcher the product ends the bar, before the bell, and is what gives way when the bar is narrow. */
  .topbar__apps ~ .topbar__product {
    flex: 1;
    text-align: end;
  }

  .topbar__product {
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .shell__rail {
    position: fixed;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 40;
    width: min(18rem, 85vw);
    visibility: hidden;
    transform: translateX(-100%);
  }

  .shell__rail--animated {
    transition:
      transform var(--motion-pane) var(--ease),
      visibility 0s linear var(--motion-pane);
  }

  .shell__rail--open {
    visibility: visible;
    transform: none;
    transition-delay: 0s;
  }

  .shell__scrim {
    position: fixed;
    inset: 0;
    z-index: 35;
    background: var(--color-scrim);
  }
}
</style>
