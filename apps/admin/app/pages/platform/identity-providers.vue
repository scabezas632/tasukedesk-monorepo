<script setup lang="ts">
import { computed } from 'vue';
import type { IdentityProvider } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import IdentityProvidersPanel from '../../components/platform/IdentityProvidersPanel.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('platform.providers.title') });

// The administrator of the organization only (the `platformAdmin` mark of /v1/me, ADR-0030): nothing is asked of the API for anyone else, and the API still decides every call.
const { me, agent } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);
const providers = useAsyncData(
  'identity-providers',
  () => (entitled.value ? api<{ items: IdentityProvider[] }>('/api/identity-providers') : Promise.resolve(null)),
  { watch: [entitled] },
);
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(providers.error.value),
    dataReady: providers.data.value !== null && providers.data.value !== undefined,
  }),
);
const submit = useConfigSubmit(() => providers.refresh());
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? providers.refresh() : undefined]);
/**
 * The return page of the code flow on this panel (docs/09): what the organization registers at its provider and in the provider's return addresses. The BFF says it (S9:
 * `/api/organization`, from its configuration and the organization of the subdomain, never the browser's URL); the page's own origin only while that answer is not there.
 */
const panel = useFetch('/api/organization', { key: 'panel-organization', $fetch: useApi() });
const pageCallbackUrl = `${useRequestURL().origin}/auth/oidc/callback`;
const callbackUrl = computed(() => {
  const answer = panel.data.value as { oidcCallbackUrl?: unknown } | null | undefined;
  return typeof answer?.oidcCallbackUrl === 'string' ? answer.oidcCallbackUrl : pageCallbackUrl;
});
const now = Date.now();
</script>

<template>
  <ConfigPage
    :title="t('platform.providers.title')"
    :description="t('platform.providers.description')"
    product-name=""
    audience="platform"
    section="access"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <IdentityProvidersPanel
      :providers="providers.data.value?.items ?? []"
      :callback-url="callbackUrl"
      :submit="submit"
      :now="now"
    />
  </ConfigPage>
</template>
