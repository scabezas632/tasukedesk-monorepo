<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { Company, Contact, ContactList } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ContactsTable from '../../components/contacts/ContactsTable.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiState from '../../components/ui/UiState.vue';
import { sortedCompanies } from '../../utils/companies';
import { MAX_CONTACT_SEARCH_LENGTH, SEARCH_DEBOUNCE_MS, cleanSearch, contactsRequest, createDebounce, memberProducts } from '../../utils/contacts';
import type { ContactFilters } from '../../utils/contacts';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';

/**
 * The contacts directory (ADR-0057): the customers the products of the agent know, a page at a time, narrowed by a product, a company and a search. The API decides which contacts each agent
 * sees and whether with their e-mail (the help desk of a product that knows them); this page shows what comes. The text of a search is personal data: it lives in this page only, travels in
 * the body of a POST (`contactsRequest`) and never in the address, the route or the browser's history, so a reload or a link starts without it.
 */
const { t } = useI18n();
const api = useApi();
const { me, agent, productList } = useWorkspace();
useHead({ title: () => t('contacts.title') });

// ADR-0057 §2: contacts are seen through a role in a product; the platform mark alone shows none, so the screen asks nothing for an agent without one.
const entitled = computed(() => agent.value !== undefined && agent.value.memberships.length > 0);
const products = computed(() => (agent.value === undefined ? [] : memberProducts(agent.value, productList.value)));
const registry = useAsyncData('companies', () => (entitled.value ? api<{ items: Company[] }>('/api/companies') : Promise.resolve(null)), { watch: [entitled] });
const companies = computed(() => sortedCompanies(registry.data.value?.items ?? []));
/** A registry that could not be read is not an empty one: the company filter says so and offers to read it again; the contacts stay usable meanwhile. */
const registryFailed = computed(() => registry.error.value !== undefined && registry.error.value !== null);

const typed = ref('');
const searched = ref('');
const productFilter = ref('');
const companyFilter = ref('');
const debounce = createDebounce((text: string) => (searched.value = text), SEARCH_DEBOUNCE_MS);
watch(typed, (text) => debounce.call(text));
onScopeDispose(debounce.cancel);

const filters = computed<ContactFilters>(() => ({
  q: cleanSearch(searched.value) ?? '',
  ...(productFilter.value === '' ? {} : { productId: productFilter.value }),
  ...(companyFilter.value === '' ? {} : { companyId: companyFilter.value }),
}));
const narrowed = computed(() => filters.value.q !== '' || filters.value.productId !== undefined || filters.value.companyId !== undefined);

type Store = ReturnType<typeof createTicketListStore<Contact>>;
const store = shallowRef<Store>();
/** A new list whenever what is asked changes; the old one is dropped with whatever it was still fetching. The text counts as the API compares it: spaces around it change nothing. */
watch(
  [entitled, () => JSON.stringify(filters.value)],
  () => {
    if (!entitled.value) {
      store.value = undefined;
      return;
    }
    const asked = filters.value;
    store.value = createTicketListStore<Contact>((cursor) => {
      const request = contactsRequest(asked, cursor);
      return api<ContactList>(request.url, request.options);
    });
    void store.value.load();
  },
  { immediate: true },
);

const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: me.error.value === undefined || me.error.value === null ? undefined : problemCode(me.error.value),
    entitled: entitled.value,
    dataError: undefined,
    dataReady: true,
  }),
);
const retry = (): Promise<unknown> => me.refresh();
</script>

<template>
  <ConfigPage
    :title="t('contacts.title')"
    :description="t('contacts.description')"
    product-name=""
    audience="member"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div
      class="contacts-page__bar"
      role="search"
    >
      <UiInput
        v-model="typed"
        class="contacts-page__search"
        data-part="search"
        type="search"
        :label="t('contacts.search')"
        :hint="t('contacts.searchHint')"
        :maxlength="MAX_CONTACT_SEARCH_LENGTH"
      />
      <UiSelect
        v-model="productFilter"
        data-part="product-filter"
        :label="t('contacts.filters.product')"
        :placeholder="t('contacts.filters.allProducts')"
        :options="products.map((product) => ({ value: product.id, label: product.name }))"
      />
      <UiSelect
        v-model="companyFilter"
        data-part="company-filter"
        :label="t('contacts.filters.company')"
        :placeholder="t('contacts.filters.allCompanies')"
        :options="companies.map((company) => ({ value: company.id, label: company.name }))"
      />
      <div
        v-if="registryFailed"
        class="contacts-page__companies-failed"
        role="alert"
        data-part="companies-failed"
      >
        <p>{{ t('contacts.filters.companiesFailed') }}</p>
        <UiButton
          variant="secondary"
          @click="registry.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
    </div>

    <section
      class="contacts-page__results"
      :aria-label="t('contacts.table')"
      :aria-busy="store?.state.status === 'loading' ? 'true' : undefined"
    >
      <UiState
        v-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
        kind="loading"
        :title="t('common.loading')"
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
        v-else-if="store.state.items.length === 0 && narrowed"
        kind="empty"
        :title="t('contacts.noMatch.title')"
        :description="t('contacts.noMatch.text')"
      />
      <UiState
        v-else-if="store.state.items.length === 0"
        kind="empty"
        :title="t('contacts.empty.title')"
        :description="t('contacts.empty.text')"
      />
      <template v-else>
        <ContactsTable :contacts="store.state.items" />
        <div class="contacts-page__more">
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
            {{ t('contacts.loadMore') }}
          </UiButton>
          <p
            v-else
            class="contacts-page__end"
          >
            {{ t('contacts.end') }}
          </p>
        </div>
      </template>
    </section>
  </ConfigPage>
</template>

<style scoped>
.contacts-page__bar {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-3);
  align-items: start;
}

@media (max-width: 47.99rem) {
  .contacts-page__bar {
    grid-template-columns: minmax(0, 1fr);
  }
}

.contacts-page__companies-failed {
  display: flex;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  gap: var(--space-2);
  align-items: center;
  color: var(--color-ink);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
}

.contacts-page__companies-failed p {
  margin: 0;
}

.contacts-page__results {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.contacts-page__more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}

.contacts-page__end {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
