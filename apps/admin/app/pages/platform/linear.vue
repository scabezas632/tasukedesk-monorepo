<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LinearConnectionState, LinearProductLinkSummaryList } from '@tasuke/sdk';
import ConfigDialog from '../../components/config/ConfigDialog.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import LinearConnectionCard from '../../components/linear/LinearConnectionCard.vue';
import LinearProductLinksTable from '../../components/linear/LinearProductLinksTable.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import { useLinearConnect } from '../../composables/useLinearConnect';
import { linkedProductRows } from '../../utils/linear';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * The organization's «Linear» page (ADR-0124 §1), for its administrator (TENANT_ADMIN, the platform mark), in self-hosted and hosted mode alike: the workspace connection and the
 * organization's products with their link. Each link is its product's PRODUCT_ADMIN's, on the product's own «Linear» page. Nothing is asked of the API for anyone else.
 */
const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('linear.organization.title') });

const { me, agent, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const connection = useAsyncData('linear-connection', () => (entitled.value ? api<LinearConnectionState>('/api/integrations/linear/connection') : Promise.resolve(null)), { watch: [entitled] });
const connected = computed(() => connection.data.value?.connection !== null && connection.data.value?.connection !== undefined);
const links = useAsyncData('linear-product-links', () => (entitled.value ? api<LinearProductLinkSummaryList>('/api/integrations/linear/product-links') : Promise.resolve(null)), { watch: [entitled] });
// The organization's whole catalog: its administrator may have no role in any product, so the workspace's list (products with a role) is not it.
const products = useAsyncData('linear-products', () => (entitled.value ? api<{ items: { id: string; name: string }[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const rows = computed(() => (links.data.value && products.data.value ? linkedProductRows(products.data.value.items, links.data.value.items) : undefined));
// The products whose «Linear» page this administrator may open: that page is its product's PRODUCT_ADMIN's (the platform mark alone configures no product, ADR-0017).
const administered = computed(() => (agent.value?.memberships ?? []).filter((membership) => membership.role === 'PRODUCT_ADMIN').map((membership) => membership.productId));

const say = (error: unknown): void => void pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });

const busy = ref<'connect' | 'disconnect'>();
const startConnection = useLinearConnect();
async function connect(): Promise<void> {
  busy.value = 'connect';
  let refused: string | undefined;
  try {
    refused = await startConnection();
  } catch (error) {
    refused = problemCode(error);
  } finally {
    busy.value = undefined;
  }
  if (refused !== undefined) pushToast({ kind: 'error', message: t(problemMessageKey(refused, (key) => te(key))) });
}

const confirming = ref(false);
async function disconnect(): Promise<void> {
  busy.value = 'disconnect';
  try {
    await api('/api/integrations/linear/connection', { method: 'DELETE' });
    confirming.value = false;
    pushToast({ kind: 'success', message: t('linear.connection.toast.disconnected') });
    await Promise.all([connection.refresh(), links.refresh()]);
  } catch (error) {
    say(error);
  } finally {
    busy.value = undefined;
  }
}

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(connection.error.value),
    dataReady: connection.data.value !== null && connection.data.value !== undefined,
  }),
);
// A failed products request is said next to the connection, never shown as an organization without products (review t9d).
const productsFailure = computed(() => failure(links.error.value) ?? failure(products.error.value));
const retryProducts = (): Promise<unknown> => Promise.all([links.refresh(), products.refresh()]);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? Promise.all([connection.refresh(), links.refresh(), products.refresh()]) : undefined]);
</script>

<template>
  <ConfigPage
    :title="t('linear.organization.title')"
    :description="t('linear.organization.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div
      v-if="connection.data.value"
      class="linear-org"
    >
      <LinearConnectionCard
        :state="connection.data.value"
        :busy="busy"
        @connect="connect"
        @disconnect="confirming = true"
      />
      <div
        v-if="connected && productsFailure !== undefined"
        class="linear-org__failed"
        data-part="linear-products-failed"
      >
        <UiState
          kind="error"
          compact
          :title="t('linear.products.failed')"
          :code="productsFailure"
        />
        <UiButton
          data-part="linear-products-retry"
          @click="retryProducts"
        >
          {{ t('linear.products.retry') }}
        </UiButton>
      </div>
      <LinearProductLinksTable
        v-else-if="connected && rows"
        :rows="rows"
        :administered="administered"
      />
    </div>
    <ConfigDialog
      :open="confirming"
      :title="t('linear.connection.disconnectTitle')"
      :submit-label="t('linear.connection.disconnect')"
      :busy="busy === 'disconnect'"
      data-part="linear-disconnect-dialog"
      @submit="disconnect"
      @close="confirming = false"
    >
      <p>{{ t('linear.connection.disconnectText') }}</p>
    </ConfigDialog>
  </ConfigPage>
</template>

<style scoped>
.linear-org {
  display: grid;
  gap: var(--space-5);
}

.linear-org__failed {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
}
</style>
