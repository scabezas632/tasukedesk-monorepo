<script setup lang="ts">
import { computed, watch } from 'vue';
import { RELEASES } from '../changelog/releases';
import ChangelogReleases from '../components/changelog/ChangelogReleases.vue';
import ConfigPage from '../components/config/ConfigPage.vue';
import { useChangelogNotice } from '../composables/useChangelogNotice';

/**
 * «Cambios recientes»: what each version of Tasuke Desk brought, in plain words for the people who use the panel, newest first. The version at the foot of the rail opens it, and
 * every signed-in agent reads it. The releases travel inside the panel's image (`changelog/releases.ts`), so the page needs nothing from the API; it only marks the installed
 * version, read with the request the rail already makes (same key, so it is asked once). Without that version the page still lists every release. Reading it sees every release
 * for the agent, so «Nuevo» leaves the version in the rail.
 */
const { t, locale } = useI18n();
const api = useApi();
useHead({ title: () => t('changelog.title') });
const { data } = useFetch<{ version: string }>('/api/version', { key: 'panel-version', $fetch: api, lazy: true });
const installed = computed(() => data.value?.version);
const { agent } = useWorkspace();
const notice = useChangelogNotice({ agentId: () => agent.value?.id });
watch(
  () => agent.value?.id,
  (agentId) => {
    if (agentId !== undefined) notice.markAllSeen();
  },
  { immediate: true },
);
</script>

<template>
  <ConfigPage
    :title="t('changelog.title')"
    :description="t('changelog.description')"
    product-name=""
    audience="member"
    state="ready"
  >
    <ChangelogReleases
      :releases="RELEASES"
      :locale="locale"
      :installed="installed"
    />
  </ConfigPage>
</template>
