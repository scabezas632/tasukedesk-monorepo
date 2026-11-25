<script setup lang="ts">
import { computed } from 'vue';
import type { BulkCustomFieldAdoptionResult, CustomFieldUnification, CustomFieldUnifications, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import OrganizationFieldsPanel from '../../components/platform/OrganizationFieldsPanel.vue';
import { runConfigAction } from '../../utils/config-actions';
import type { ConfigAction } from '../../utils/config-actions';
import type { ProductChoice } from '../../utils/platform-admin';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t } = useI18n();
const api = useApi();
const { me, agent } = useWorkspace();
useHead({ title: () => t('organizationFields.title') });

// ADR-0120 §6: the fields of the organization are its administrator's (TENANT_ADMIN); nothing is asked of the API for anyone else, and the API still decides.
const entitled = computed(() => agent.value?.platformAdmin === true);
const fields = useAsyncData('organization-custom-fields', () => (entitled.value ? api<OrganizationCustomFieldCatalog>('/api/organization/custom-fields') : Promise.resolve(null)), { watch: [entitled] });
const catalog = useAsyncData('platform-products', () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(fields.error.value) ?? failure(catalog.error.value),
    dataReady: fields.data.value !== undefined && fields.data.value !== null && catalog.data.value !== undefined && catalog.data.value !== null,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), fields.refresh(), catalog.refresh()]);

const submit = (action: ConfigAction) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => fields.refresh(),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });

/** §2: the adoption answers one outcome per product, which the dialog says; the catalog of the organization does not change with it. */
const adopt = (fieldId: string, productIds: string[]): Promise<BulkCustomFieldAdoptionResult> =>
  api<BulkCustomFieldAdoptionResult>(`/api/organization/custom-fields/${encodeURIComponent(fieldId)}/adoptions`, { method: 'POST', body: { productIds } });

/** ADR-0120 §5 «Unificar»: the products that could unify a field into this one, and asking for one; once one ends, the catalog is read again (who uses the field). */
const loadUnifications = (fieldId: string): Promise<CustomFieldUnifications> => api<CustomFieldUnifications>(`/api/organization/custom-fields/${encodeURIComponent(fieldId)}/unifications`);
const unify = (fieldId: string, productId: string, localFieldId: string): Promise<CustomFieldUnification> =>
  api<CustomFieldUnification>(`/api/organization/custom-fields/${encodeURIComponent(fieldId)}/unifications`, { method: 'POST', body: { productId, localFieldId } });
</script>

<template>
  <ConfigPage
    :title="t('organizationFields.title')"
    :description="t('organizationFields.description')"
    product-name=""
    audience="platform"
    section="products"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <OrganizationFieldsPanel
      v-if="fields.data.value"
      :catalog="fields.data.value"
      :products="catalog.data.value?.items ?? []"
      :submit="submit"
      :adopt="adopt"
      :load-unifications="loadUnifications"
      :unify="unify"
      @unified="fields.refresh()"
    />
  </ConfigPage>
</template>
