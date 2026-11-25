import { computed } from 'vue';
import type { OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import { useCustomFieldCatalog } from './useCustomFieldCatalog';

/**
 * ADR-0118 §9: «Formulario», everything that decides what the customer sees in the widget's form, on one page of the product's tickets section; what its page shows.
 * ADR-0120 §2, §12: the fields of the organization the product may use, read by its administrator. Without them the page still works, with no field to add from the
 * organization. The organization's page is linked only for its administrator, who is the one who may open it.
 */
export function useProductFormScreen() {
  const api = useApi();
  const { productId: workspaceProduct, agent } = useWorkspace();
  const fields = useCustomFieldCatalog(workspaceProduct);
  // A write may change the organization's fields too (ADR-0120 §5: a promotion), so they are read again with the catalog. Their read needs `administers`, which the
  // screen gives, so the screen reaches it through this holder, declared first: a refresh asked before the read exists rereads the catalog only, never a variable that
  // is not initialized yet.
  const rereadOrganization = { run: (): Promise<unknown> => Promise.resolve() };
  const { productId, productName, administers, directory, state: screenState, code: screenCode, retry: retryScreen, submit } = useConfigScreen({
    alsoRefresh: () => Promise.all([fields.refresh(), rereadOrganization.run()]),
  });
  const organization = useAsyncData('organization-custom-fields', () => (administers.value ? api<OrganizationCustomFieldCatalog>('/api/organization/custom-fields') : Promise.resolve(null)), { watch: [administers] });
  rereadOrganization.run = () => organization.refresh();
  const organizationFields = computed(() => (organization.error.value ? undefined : (organization.data.value ?? undefined)));
  const organizationPage = computed(() => (agent.value?.platformAdmin === true ? '/platform/organization-fields' : undefined));
  /** ADR-0120 §5, §6: passing a field of the product to the organization is the organization administrator's; the API still decides. */
  const canPromote = computed(() => agent.value?.platformAdmin === true);
  /** The screen waits for the catalog too, and a catalog that could not be read is the screen's error, with its retry. */
  const state = computed(() => {
    if (screenState.value !== 'ready') return screenState.value;
    if (fields.error.value !== undefined && fields.error.value !== null) return 'error';
    return fields.ready.value ? 'ready' : 'loading';
  });
  const code = computed(() => screenCode.value ?? (fields.error.value === undefined || fields.error.value === null ? undefined : problemCode(fields.error.value)));
  const retry = (): Promise<unknown> => Promise.all([retryScreen(), fields.refresh()]);
  return { productId, productName, directory, fields, submit, organizationFields, organizationPage, canPromote, state, code, retry };
}
