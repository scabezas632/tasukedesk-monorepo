<script setup lang="ts">
import { computed } from 'vue';
import AuthFrame from './components/auth/AuthFrame.vue';
import { errorPage } from './components/auth/error-page';
import UiButton from './components/ui/UiButton.vue';
import UiNotice from './components/ui/UiNotice.vue';
import { usePanelTasu } from './composables/usePanelTasu';
import { tasuLineKey } from './utils/tasu-words';

/**
 * The panel's error page (proposal 1): an address that matches no page, or a failure Nuxt could not leave inside a page, on the «Agenda abierta» frame. It renders outside the layouts, so it
 * leans on nothing of the shell nor on the agent's data: it shows only the status (and the path on a 404, never the status text, a stack or a problem detail) and reads only whether this
 * browser has a session, to choose the way out. A ticket that does not exist is a state of the ticket pane, not this page.
 */
const props = defineProps<{ error: unknown }>();
const { t } = useI18n();

/**
 * Whether this browser has a session, from the client's own copy (the auth middleware fetched it on the navigation that failed). Read once and never fetched here: a request could end in a
 * 401, whose handler navigates, and the page must not throw nor loop. A copy that cannot be read counts as no session: the sign-in sends an agent who still has one on to the inbox.
 */
function hasSession(): boolean {
  try {
    return useUserSession().loggedIn.value === true;
  } catch {
    return false;
  }
}

/** Read once, on purpose: the page never reads the auth state again while it stands, so only the error below follows the prop; the way out it offers stays the one of the session it opened with. */
const signedIn = hasSession();
/** Follows the prop: a retry or a way out that fails again hands this page a new error, maybe with another status. */
const view = computed(() => errorPage(props.error, signedIn, typeof window === 'undefined' ? undefined : window.location.pathname));
const title = computed(() => t(`errorPage.${view.value.kind}.title`));
const code = computed(() => {
  const status = t('errorPage.code', { status: view.value.status });
  return view.value.path === undefined ? status : `${status} · ${view.value.path}`;
});
useHead({ title: () => title.value });
/** Tasu adds a line of its category only when the page does not exist (ADR-0190): a failure is no moment for one. */
const { category } = usePanelTasu();
const openedOn = new Date();
const speech = computed(() => {
  const line = view.value.kind === 'notFound' ? tasuLineKey(category.value, 'notFound', openedOn) : undefined;
  return line === undefined ? undefined : t(line);
});

/** Every way out clears the error first: Nuxt keeps showing this page until it does. The retry shows the page again from the start, which runs everything that failed once more. */
const leave = (): Promise<void> => clearError({ redirect: view.value.exit.to });
async function retry(): Promise<void> {
  try {
    await clearError();
  } catch (reason) {
    // The panel has no client logger: the browser console, with the kind of failure only (its message could carry an address). The reload shows the page again whatever clearing answered.
    console.warn('error page: clearing the error failed before the reload', reason instanceof Error ? reason.name : typeof reason);
  }
  window.location.reload();
}
</script>

<template>
  <AuthFrame
    :title="title"
    :pose="view.pose"
    :speech="speech"
  >
    <p data-part="error-text">
      {{ t(`errorPage.${view.kind}.text`) }}
    </p>
    <div class="error-page__actions">
      <UiButton
        v-if="view.retry"
        data-part="retry"
        @click="retry"
      >
        {{ t('common.retry') }}
      </UiButton>
      <UiButton
        :variant="view.retry ? 'secondary' : 'action'"
        data-part="exit"
        @click="leave"
      >
        {{ t(view.exit.key) }}
      </UiButton>
    </div>
    <UiNotice
      tone="fact"
      silent
      data-part="error-code"
    >
      <span class="error-page__code">{{ code }}</span>
    </UiNotice>
  </AuthFrame>
</template>

<style scoped>
.error-page__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.error-page__code {
  overflow-wrap: anywhere; /* a long mistyped address breaks instead of widening the page */
}
</style>
