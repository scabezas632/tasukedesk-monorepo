<script setup lang="ts">
import { computed } from 'vue';
import type { Company } from '@tasuke/sdk';
import CompaniesPanel from '../../components/config/CompaniesPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
const { me, agent } = useWorkspace();
const { refresh: refreshDirectory } = useDirectory();
useHead({ title: () => t('config.companies.title') });

const entitled = computed(() => agent.value !== undefined && (agent.value.platformAdmin || agent.value.memberships.length > 0));
// The registry is asked for only once the agent is known to be entitled to read it (and again if that turns out to change); the screen needs nothing else of the workspace.
const registry = useAsyncData('companies', () => (entitled.value ? api<{ items: Company[] }>('/api/companies') : Promise.resolve(null)), { watch: [entitled] });
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: me.error.value === undefined || me.error.value === null ? undefined : problemCode(me.error.value),
    entitled: entitled.value,
    dataError: registry.error.value === undefined || registry.error.value === null ? undefined : problemCode(registry.error.value),
    dataReady: registry.data.value !== undefined && registry.data.value !== null,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), registry.refresh()]);
// A company changes the names every ticket shows, so the directory of the product in use is read again with the registry.
const submit = useConfigSubmit(() => Promise.all([registry.refresh(), refreshDirectory()]));
</script>

<template>
  <ConfigPage
    :title="t('config.companies.title')"
    :description="t('config.companies.description')"
    product-name=""
    audience="member"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <CompaniesPanel
      :companies="registry.data.value?.items ?? []"
      :can-manage="agent?.platformAdmin === true"
      :submit="submit"
    />
  </ConfigPage>
</template>
