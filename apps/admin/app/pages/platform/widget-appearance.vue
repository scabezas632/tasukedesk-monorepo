<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { OrganizationWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import WidgetAppearancePanel from '../../components/config/WidgetAppearancePanel.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { latestWidgetRetry, organizationWidgetView } from '../../utils/widget-appearance';
import type { WidgetAppearanceView } from '../../utils/widget-appearance';

/**
 * ADR-0107 §22: Organización › Productos › «Apariencia del widget», the appearance every product inherits option by option. Its administrator (TENANT_ADMIN, the
 * platform mark) edits it in single and hosted mode alike; nothing is asked of the API for anyone else, and the API still decides every read and write. It is the
 * product «Widget» page's panel over the organization's view, which has nothing above it but the Tasuke defaults; a change that leaves a product that inherits
 * it below the recommended contrast is saved, and those products are listed in a warning (ADR-0119).
 */
const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('config.orgWidget.title') });

const ROUTE = '/api/installation/widget-appearance';
const { me, agent, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);
const read = (request: Promise<OrganizationWidgetAppearance>): Promise<WidgetAppearanceView> => request.then(organizationWidgetView);
const appearance = useAsyncData('organization-widget-appearance', () => (entitled.value ? read(api<OrganizationWidgetAppearance>(ROUTE)) : Promise.resolve(null)), { watch: [entitled] });

/** A retry of the workspace that rejected: the page stays in its error state until a later retry answers. */
const retryFailure = ref<unknown>();
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(retryFailure.value ?? me.error.value),
    entitled: entitled.value,
    dataError: failure(appearance.error.value),
    dataReady: appearance.data.value !== null && appearance.data.value !== undefined,
  }),
);
/** «Reintentar» reads the workspace and the view again; a rejection of the workspace shows as the error state. The latest retry wins. */
const retries = latestWidgetRetry(me.refresh, () => (entitled.value ? appearance.refresh() : undefined), (failure) => (retryFailure.value = failure));
const retry = retries.run;
/**
 * A workspace that answered by another read drops a settled failed retry, so its error does not stick; a retry in flight keeps its outcome. It watches the read itself, not its error: a retry can fail while
 * that error stays empty, and every read that answers goes through `pending` to `success`. Synchronous, so no read is missed between flushes.
 */
watch(
  () => me.status.value,
  (status) => {
    if (status === 'success') retries.forget();
  },
  { flush: 'sync' },
);

const save = (body: WidgetAppearanceOptions): Promise<WidgetAppearanceView> => read(api<OrganizationWidgetAppearance>(ROUTE, { method: 'PUT', body }));
function uploadLogo(theme: 'light' | 'dark', file: File): Promise<WidgetAppearanceView> {
  const form = new FormData();
  form.append('file', file, file.name);
  return read(api<OrganizationWidgetAppearance>(`${ROUTE}/logos/${theme}`, { method: 'PUT', body: form }));
}
const removeLogo = (theme: 'light' | 'dark'): Promise<WidgetAppearanceView> => read(api<OrganizationWidgetAppearance>(`${ROUTE}/logos/${theme}`, { method: 'DELETE' }));
/** The BFF serves the logo uncached at one address per theme; the ref in the query makes a new logo a new image for the browser. */
const logoUrl = (theme: 'light' | 'dark', ref: string): string => `${ROUTE}/logos/${theme}?v=${encodeURIComponent(ref)}`;
</script>

<template>
  <ConfigPage
    :title="t('config.orgWidget.title')"
    :description="t('config.orgWidget.description')"
    product-name=""
    audience="platform"
    section="products"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <WidgetAppearancePanel
      v-if="appearance.data.value"
      key="organization"
      subject="organization"
      level="organization"
      :product-name="t('config.orgWidget.previewName')"
      :view="appearance.data.value"
      :logo-url="logoUrl"
      :save="save"
      :upload-logo="uploadLogo"
      :remove-logo="removeLogo"
    />
  </ConfigPage>
</template>
