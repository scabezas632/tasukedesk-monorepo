<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { Company, TicketList, TicketListItem } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ContactHistory from '../../components/contacts/ContactHistory.vue';
import UiChip from '../../components/ui/UiChip.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';
import { PAGE_SIZE } from '../../utils/ticket-query';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.companyId === 'string' && UUID.test(route.params.companyId) });

/**
 * One company of the registry (ADR-0032, updated): its name and e-mail domains, and the history of its tickets. A ticket belongs to the company its snapshot says (a link made from a ticket
 * keeps it current, ADR-0041), so the history is the list of tickets with that company, in every product of the viewer and never one they may not read: no product filter is sent, the API
 * scopes the list to the agent (product owner decision, 2026-10-15), and each row says its product, as on the page of a contact. It is read-only
 * for everybody who may read the registry (ADR-0038); renaming and the domains stay on the list of companies, for the platform admin.
 */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const { me, agent, productList } = useWorkspace();

const companyId = computed(() => String(route.params.companyId));
const entitled = computed(() => agent.value !== undefined && (agent.value.platformAdmin || agent.value.memberships.length > 0));
const company = useAsyncData(() => `company-${companyId.value}`, () => (entitled.value ? api<Company>(`/api/companies/${encodeURIComponent(companyId.value)}`) : Promise.resolve(null)), { watch: [entitled, companyId] });
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: me.error.value === undefined || me.error.value === null ? undefined : problemCode(me.error.value),
    entitled: entitled.value,
    dataError: company.error.value === undefined || company.error.value === null ? undefined : problemCode(company.error.value),
    dataReady: shown.value !== undefined,
  }),
);
/** The company on screen is the one the address names: a page reused from one company to the next shows nothing of the first while the second loads. */
const shown = computed(() => (company.data.value?.id.toLowerCase() === companyId.value.toLowerCase() ? company.data.value : undefined));
useHead({ title: () => shown.value?.name ?? t('config.companies.title') });

type Store = ReturnType<typeof createTicketListStore<TicketListItem>>;
const store = shallowRef<Store>();
/** A new history whenever the company changes; the old one is dropped with whatever it was still fetching. The product in use plays no part. */
const known = computed(() => shown.value !== undefined);
/** Tickets are seen through a role in a product (ADR-0057 §2): the organization admin without one reads the registry but has no ticket to see, so the history is not asked for. */
const seesTickets = computed(() => agent.value !== undefined && agent.value.memberships.length > 0);
watch(
  [companyId, entitled, known, seesTickets],
  () => {
    if (!entitled.value || !known.value || !seesTickets.value) {
      store.value = undefined;
      return;
    }
    const id = companyId.value;
    store.value = createTicketListStore<TicketListItem>((cursor) =>
      api<TicketList>('/api/tickets', { query: { companyId: id, sort: 'newest', limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) } }),
    );
    void store.value.load();
  },
  { immediate: true },
);

const retry = (): Promise<unknown> => Promise.all([me.refresh(), company.refresh()]);
</script>

<template>
  <div class="company">
    <ConfigPage
      :title="shown?.name ?? t('config.companies.title')"
      product-name=""
      audience="member"
      :breadcrumb="{ label: t('companies.back'), to: '/companies' }"
      :state="screen.state"
      :code="screen.state === 'error' ? screen.code : undefined"
      @retry="retry"
    >
      <section
        class="company__domains"
        :aria-label="t('config.companies.columns.domains')"
      >
        <ul
          v-if="(shown?.domains.length ?? 0) > 0"
          class="cfg-chips"
        >
          <UiChip
            v-for="domain in shown?.domains"
            :key="domain"
            data-part="domain"
          >
            {{ domain }}
          </UiChip>
        </ul>
        <p
          v-else
          class="cfg-muted"
        >
          {{ t('config.companies.noDomains') }}
        </p>
      </section>

      <section
        class="company__history"
        aria-labelledby="company-history"
      >
        <h2 id="company-history">
          {{ t('companies.history.title') }}
        </h2>
        <UiState
          v-if="!seesTickets"
          kind="empty"
          data-part="no-membership"
          :title="t('companies.history.noMembership.title')"
          :description="t('companies.history.noMembership.text')"
        />
        <UiState
          v-else-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
          kind="loading"
          :title="t('inbox.loading')"
        />
        <UiState
          v-else-if="store.state.status === 'error'"
          kind="error"
          :code="problemCode(store.state.error)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="store.load()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="store.state.items.length === 0"
          kind="empty"
          :title="t('companies.history.empty.title')"
          :description="t('companies.history.empty.text')"
        />
        <template v-else>
          <ContactHistory
            :items="store.state.items"
            :products="productList"
            :label="t('companies.history.title')"
            show-customer
          />
          <div class="company__more">
            <UiState
              v-if="store.state.loadMoreError"
              kind="error"
              :code="problemCode(store.state.loadMoreError)"
            />
            <UiButton
              v-if="store.state.hasMore"
              variant="secondary"
              :busy="store.state.loadingMore"
              @click="store.loadMore()"
            >
              {{ t('inbox.loadMore') }}
            </UiButton>
            <p
              v-else
              class="company__end"
            >
              {{ t('inbox.end') }}
            </p>
          </div>
        </template>
      </section>
    </ConfigPage>
  </div>
</template>

<style scoped>
.company__domains {
  margin-bottom: var(--space-4);
}

.company__history {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.company__more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}

.company__end {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
