<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Company, CompanySlaAssignmentListItemsItem, CreateSlaPolicyRequest, ProductSla, SlaPolicyList, UpdateProductSlaRequest } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import SlaPanel from '../../components/config/SlaPanel.vue';
import SlaCompanies from '../../components/config/sla/SlaCompanies.vue';
import SlaPolicies from '../../components/config/sla/SlaPolicies.vue';
import type { SlaPolicyActions } from '../../components/config/sla/SlaPolicies.vue';
import SlaSummary from '../../components/config/sla/SlaSummary.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import { administersProduct, memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { saveSla } from '../../utils/sla';
import type { SlaSaveOutcome } from '../../utils/sla';
import { assignPolicy, createPolicy, removePolicy, setDefaultPolicy, updatePolicy } from '../../utils/sla-policies';
import type { PolicyOutcome } from '../../utils/sla-policies';
import { pushToast } from '../../utils/toasts';

const { t } = useI18n();
const api = useApi();
// The product administrator edits the SLA (ADR-0017); any other member of the product reads it (ADR-0038). Who has no role in it is told the screen is not theirs.
const { productId, productName, directory, state: configState, code: baseCode, retry } = useConfigScreen();
const { agent } = useWorkspace();
const readOnly = computed(() => agent.value !== undefined && !administersProduct(agent.value, productId.value) && memberOfProduct(agent.value, productId.value));
const baseState = computed(() => (configState.value === 'forbidden' && readOnly.value ? 'ready' : configState.value));

/**
 * Three tabs (ADR-0060 §6): «General» (the switch, the pause and the calendar the policies share), «Políticas» (the named sets of targets, one the default) and «Empresas»
 * (the policy of each company of the organization in this product). The SLA and the policies are read with the page; the registry and the assignments when «Empresas» opens.
 */
type Tab = 'general' | 'policies' | 'companies';
const tab = ref<Tab>('general');
const tabs = computed(() => [
  { id: 'general', label: t('config.sla.tabs.general') },
  { id: 'policies', label: t('config.sla.tabs.policies') },
  { id: 'companies', label: t('config.sla.tabs.companies') },
]);
const selectTab = (next: string): void => void (tab.value = next as Tab);

// The SLA of the product (ADR-0058): read once the product is known, saved whole, read again after a save.
const { data: sla, error: slaError, refresh } = useAsyncData(
  () => `sla-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ProductSla>(`/api/products/${productId.value}/sla`)),
  { watch: [productId] },
);
// The policies of the product (ADR-0060): the «Políticas» tab, the choices of «Empresas» and the targets a new policy starts from.
const { data: policies, error: policiesError, refresh: refreshPolicies } = useAsyncData(
  () => `sla-policies-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<SlaPolicyList>(`/api/products/${productId.value}/sla/policies`)),
  { watch: [productId] },
);

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : slaError.value ? 'error' : !sla.value ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (slaError.value ? problemCode(slaError.value) : undefined));

/** The registry of companies and the assignments of the product, read the first time «Empresas» opens and again after a change that moves companies. */
const companies = ref<{ status: 'idle' | 'loading' | 'ready' | 'error'; registry: Company[]; assignments: CompanySlaAssignmentListItemsItem[]; error?: unknown }>({ status: 'idle', registry: [], assignments: [] });
let companiesGeneration = 0;
async function loadCompanies(): Promise<void> {
  const product = productId.value;
  if (product === undefined) return;
  const mine = ++companiesGeneration;
  if (companies.value.status !== 'ready') companies.value = { ...companies.value, status: 'loading' };
  try {
    const [registry, assignments] = await Promise.all([api<{ items: Company[] }>('/api/companies'), api<{ items: CompanySlaAssignmentListItemsItem[] }>(`/api/products/${product}/sla/companies`)]);
    if (mine === companiesGeneration) companies.value = { status: 'ready', registry: registry.items, assignments: assignments.items };
  } catch (error) {
    if (mine === companiesGeneration) companies.value = { ...companies.value, status: companies.value.status === 'ready' ? 'ready' : 'error', error };
  }
}
watch(tab, (next) => {
  if (next === 'companies' && companies.value.status === 'idle') void loadCompanies();
});
watch(productId, () => {
  companiesGeneration += 1;
  companies.value = { status: 'idle', registry: [], assignments: [] };
  if (tab.value === 'companies') void loadCompanies();
});

/** Reading again after a write: what is on screen catches up with the next reading if this one fails. */
async function quietly(read: () => Promise<unknown>): Promise<void> {
  try {
    await read();
  } catch {
    // The change is saved; the screen catches up on the next reading.
  }
}

/** Saves through the BFF; when the API takes it, says so and reads the SLA again. A refusal goes back to the form, which says it on the section it names. */
async function save(request: UpdateProductSlaRequest): Promise<SlaSaveOutcome> {
  const product = productId.value;
  if (product === undefined) return { ok: false, code: 'UNKNOWN' };
  const outcome = await saveSla((url, options) => api(url, options as never), product, request);
  if (!outcome.ok) return outcome;
  pushToast({ kind: 'success', message: t('config.toast.slaConfigured') });
  await quietly(refresh);
  return outcome;
}

const call = (url: string, options: { method: string; body?: unknown }): Promise<unknown> => api(url, options as never);
/** A change to the policies: said when the API takes it, then the policies and the SLA (whose targets are the default policy's) are read again, and the assignments when asked. */
async function policyChange<T extends object>(run: (product: string) => Promise<PolicyOutcome<T>>, toast: string, options: { companies?: boolean } = {}): Promise<PolicyOutcome<T>> {
  const product = productId.value;
  if (product === undefined) return { ok: false, code: 'UNKNOWN' };
  const outcome = await run(product);
  if (!outcome.ok) return outcome;
  pushToast({ kind: 'success', message: t(toast) });
  await Promise.all([quietly(refreshPolicies), quietly(refresh), options.companies === true && companies.value.status !== 'idle' ? loadCompanies() : Promise.resolve()]);
  return outcome;
}
const policyActions: SlaPolicyActions = {
  create: (request: CreateSlaPolicyRequest) => policyChange((product) => createPolicy(call, product, request), 'config.toast.slaPolicyCreated'),
  update: (policyId: string, request: CreateSlaPolicyRequest) => policyChange((product) => updatePolicy(call, product, policyId, request), 'config.toast.slaPolicyUpdated'),
  remove: (policyId: string) => policyChange((product) => removePolicy(call, product, policyId), 'config.toast.slaPolicyDeleted', { companies: true }),
  setDefault: (policyId: string) => policyChange((product) => setDefaultPolicy(call, product, policyId), 'config.toast.slaDefaultPolicyChanged'),
};
async function assign(companyId: string, policyId: string | null): Promise<PolicyOutcome> {
  const product = productId.value;
  if (product === undefined) return { ok: false, code: 'UNKNOWN' };
  const outcome = await assignPolicy(call, product, companyId, policyId);
  if (!outcome.ok) return outcome;
  pushToast({ kind: 'success', message: t('config.toast.slaPolicyAssigned') });
  await loadCompanies();
  return outcome;
}

const retryAll = async (): Promise<void> => {
  await retry();
  await Promise.all([refresh(), refreshPolicies()]);
};
useHead({ title: () => t('config.sla.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.sla.title')"
    :description="t('config.sla.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <div
      v-if="productId && sla"
      class="sla-page"
    >
      <UiTabs
        :model-value="tab"
        :tabs="tabs"
        :label="t('config.sla.tabs.label')"
        @update:model-value="selectTab"
      />
      <section
        v-if="tab === 'general'"
        role="tabpanel"
        :aria-label="t('config.sla.tabs.general')"
      >
        <SlaSummary
          v-if="readOnly"
          :settings="sla"
          :teams="directory.teams"
        />
        <SlaPanel
          v-else
          :product-id="productId"
          :product-name="productName"
          :settings="sla"
          :teams="directory.teams"
          :save="save"
        />
      </section>
      <section
        v-else
        role="tabpanel"
        :aria-label="tab === 'policies' ? t('config.sla.tabs.policies') : t('config.sla.tabs.companies')"
      >
        <UiState
          v-if="policiesError"
          kind="error"
          :code="problemCode(policiesError)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="refreshPolicies()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="!policies"
          kind="loading"
          :title="t('common.loading')"
        />
        <SlaPolicies
          v-else-if="tab === 'policies'"
          :policies="policies.items"
          :default-policy-id="policies.defaultPolicyId"
          :read-only="readOnly"
          :actions="policyActions"
          :measure-first-response="sla.measureFirstResponse"
        />
        <UiState
          v-else-if="companies.status === 'error'"
          kind="error"
          :code="problemCode(companies.error)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="loadCompanies()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="companies.status !== 'ready'"
          kind="loading"
          :title="t('common.loading')"
        />
        <SlaCompanies
          v-else
          :companies="companies.registry"
          :assignments="companies.assignments"
          :policies="policies.items"
          :default-policy-id="policies.defaultPolicyId"
          :read-only="readOnly"
          :assign="assign"
        />
      </section>
    </div>
  </ConfigPage>
</template>

<style scoped>
.sla-page {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
</style>
