<script setup lang="ts">
import { computed } from 'vue';
import type { InstallationStatus } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import InstallationStatusPanel from '../../components/installation/InstallationStatusPanel.vue';
import UiButton from '../../components/ui/UiButton.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';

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
</script>

<template>
  <ConfigPage
    :title="t('installation.title')"
    :description="t('installation.description')"
    product-name=""
    audience="platform"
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
</style>
