<script setup lang="ts">
import { computed } from 'vue';
import type { InstallationStatus } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import InstallationStatusPanel from '../../../components/installation/InstallationStatusPanel.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('installation.title') });

// ADR-0052 §5: the organization's administrator of a self-hosted installation only. Nothing is asked of the API for anyone else, and the API still decides (and answers 404 in hosted mode).
const { me, agent, selfHosted, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true && selfHosted.value);
const status = useAsyncData('installation-status', () => (entitled.value ? api<InstallationStatus>('/api/installation/status') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(status.error.value),
    dataReady: status.data.value !== null && status.data.value !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? status.refresh() : undefined]);

/** The pages of the installation's integrations, each at its own address and reading only its own data (the rail names them too, under «Instalación»). */
const PAGES = [
  { id: 'slack', to: '/platform/installation/slack' },
  { id: 'gmail', to: '/platform/installation/gmail' },
] as const;
</script>

<template>
  <ConfigPage
    :title="t('installation.title')"
    :description="t('installation.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div class="installation">
      <div class="installation__actions">
        <UiButton
          variant="secondary"
          data-part="refresh"
          :busy="status.status.value === 'pending'"
          @click="status.refresh()"
        >
          {{ t('installation.refresh') }}
        </UiButton>
        <NuxtLink
          class="installation__link"
          to="/platform/first-steps"
        >
          {{ t('installation.firstStepsLink') }}
        </NuxtLink>
      </div>
      <InstallationStatusPanel
        v-if="status.data.value"
        :status="status.data.value"
      />
      <nav
        class="installation__pages"
        :aria-label="t('installation.pages.label')"
        data-part="installation-pages"
      >
        <NuxtLink
          v-for="page in PAGES"
          :key="page.id"
          class="cfg-card installation__page"
          :to="page.to"
          :data-part="`page-${page.id}`"
        >
          <span class="installation__page-title">{{ t(`installation.pages.${page.id}.title`) }}</span>
          <span class="installation__page-text">{{ t(`installation.pages.${page.id}.text`) }}</span>
        </NuxtLink>
      </nav>
    </div>
  </ConfigPage>
</template>

<style scoped>
.installation {
  display: grid;
  gap: var(--space-4);
}

.installation__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.installation__link {
  font-weight: 700;
  color: var(--color-ink);
}

/* The Slack and Gmail pages, side by side where there is room: each card is one link, its title and what is done there. */
.installation__pages {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: var(--space-3);
}

.installation__page {
  display: grid;
  gap: var(--space-1);
  color: var(--color-ink);
  text-decoration: none;
}

.installation__page:hover .installation__page-title {
  text-decoration: underline;
}

.installation__page-title {
  font-weight: 700;
}

.installation__page-text {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
