<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { Company, CompanySlaPolicies, CompanyTagsByProduct, Contact, ContactList, TicketList, TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import CompanySettings from '../../components/companies/CompanySettings.vue';
import CompanyTagsPanel from '../../components/companies/CompanyTagsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ContactsTable from '../../components/contacts/ContactsTable.vue';
import FollowButton from '../../components/subscriptions/FollowButton.vue';
import InboxTable from '../../components/inbox/InboxTable.vue';
import UiChip from '../../components/ui/UiChip.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import { contactsRequest } from '../../utils/contacts';
import { companyTabQuery, companyTabs, selectedCompanyTab } from '../../utils/company-tabs';
import type { CompanyTab } from '../../utils/company-tabs';
import { administersProduct } from '../../utils/navigation';
import { useProductDirectories } from '../../composables/useProductDirectories';
import { EMPTY_DIRECTORY, createLookup } from '../../utils/directory';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';
import { ticketPath } from '../../utils/ticket-links';
import { PAGE_SIZE } from '../../utils/ticket-query';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.companyId === 'string' && UUID.test(route.params.companyId) });

/**
 * One company of the registry (ADR-0032, updated): a header with its name and e-mail domains, and tabs. «Tickets» (the default) is the history of its tickets: a ticket belongs to the company
 * its snapshot says (a link made from a ticket keeps it current, ADR-0041), so the history is the list of tickets with that company, in every product of the viewer and never one they may not
 * read: no product filter is sent, the API scopes the list to the agent (product owner decision, 2026-10-15), and each row says its product, as on the page of a contact. «Contactos» lists the
 * contacts of the company, linked to their pages. «Políticas» says, read-only, the SLA policy the company has in each product of the viewer (ADR-0060 §6). A tab the viewer cannot use is not shown (`companyTabs`), and the selected one lives in the address
 * (`?tab=`), so a tab can be linked to. «Configuración» renames the company and edits its domains, for the platform admin (creating one stays on the list); the policies are changed on Producto › SLA, by the administrator of each product.
 * ADR-0140 §1: «Seguir» / «Dejar de seguir» sits in the header, for an agent with a role in a product (`seesTickets`): the organization admin without one reads the registry and follows nothing.
 * The header counts nothing: the API has no total of the contacts of a company, and the open tickets would be one count per product and per status of each catalog.
 */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const router = useRouter();
const { me, agent, productList, productId } = useWorkspace();

const companyId = computed(() => String(route.params.companyId));
const entitled = computed(() => agent.value !== undefined && (agent.value.platformAdmin || agent.value.memberships.length > 0));
/** Tickets are seen through a role in a product (ADR-0057 §2): the organization admin without one reads the registry but has no ticket to see, so the history is not asked for. */
const seesTickets = computed(() => agent.value !== undefined && agent.value.memberships.length > 0);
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

const available = computed<CompanyTab[]>(() => (agent.value === undefined ? [] : companyTabs(agent.value)));
/** The tab the address names, or the default one: a value that is unknown, or names a tab this viewer lacks, opens the default without a word. */
const tab = computed(() => selectedCompanyTab(route.query.tab, available.value));
const tabLabels: Record<CompanyTab, string> = { tickets: 'companies.tabs.tickets', contacts: 'companies.tabs.contacts', policies: 'companies.tabs.policies', tags: 'companies.tabs.tags', settings: 'companies.tabs.settings' };
const tabs = computed(() => available.value.map((id) => ({ id, label: t(tabLabels[id]) })));
/** A tab replaces the address instead of adding to the history, like the filters of the inbox: «back» leaves the company. */
const selectTab = (next: string): void => {
  const target = selectedCompanyTab(next, available.value);
  if (target !== undefined && target !== tab.value) void router.replace({ path: route.path, query: companyTabQuery(route.query, target, available.value) });
};
/** Each panel reads its data the first time its tab opens, and keeps it while the page shows the same company. */
const opened = ref(new Set<CompanyTab>());
watch(
  [tab, companyId],
  ([next], previous) => {
    if (previous !== undefined && previous[1] !== companyId.value) opened.value = new Set();
    if (next !== undefined && !opened.value.has(next)) opened.value = new Set([...opened.value, next]);
  },
  { immediate: true },
);

/** ADR-0060 §6: the policy the company has in each product the viewer holds a role in, so it is not asked for without one, nor before «Políticas» opens. A failure is said in its panel. */
const policiesWanted = computed(() => seesTickets.value && opened.value.has('policies'));
const policies = useAsyncData(
  () => `company-sla-policies-${companyId.value}`,
  () => (policiesWanted.value ? api<CompanySlaPolicies>(`/api/companies/${encodeURIComponent(companyId.value)}/sla-policies`) : Promise.resolve(null)),
  { watch: [policiesWanted, companyId] },
);
/**
 * ADR-0091 §3: «Etiquetas», the tags the company has in each product of the viewer, read when the tab first opens, named from each product's catalog (its directory, read once per
 * product). The administrator of a product changes that product's set from here; a change reads the tags again.
 */
const tagsWanted = computed(() => seesTickets.value && opened.value.has('tags'));
const companyTags = useAsyncData(
  () => `company-tags-${companyId.value}`,
  () => (tagsWanted.value ? api<CompanyTagsByProduct>(`/api/companies/${encodeURIComponent(companyId.value)}/tags`) : Promise.resolve(null)),
  { watch: [tagsWanted, companyId] },
);
const tagProductIds = computed(() => (companyTags.data.value?.items ?? []).map((entry) => entry.productId));
const { lookups: tagLookups } = useProductDirectories(tagProductIds);
const administersTags = (product: string): boolean => agent.value !== undefined && administersProduct(agent.value, product);
const submitTags = useConfigSubmit(() => companyTags.refresh());

/** Producto › SLA is offered to who can change the policies there: the administrator of the product in use (ADR-0017). */
const editsSla = computed(() => agent.value !== undefined && administersProduct(agent.value, productId.value));

type Store = ReturnType<typeof createTicketListStore<TicketListItem>>;
const store = shallowRef<Store>();
/** A new history whenever the company changes, read once «Tickets» opens; the old one is dropped with whatever it was still fetching. The product in use plays no part. */
const known = computed(() => shown.value !== undefined);
const ticketsWanted = computed(() => opened.value.has('tickets'));
watch(
  [companyId, entitled, known, seesTickets, ticketsWanted],
  () => {
    if (!entitled.value || !known.value || !seesTickets.value || !ticketsWanted.value) {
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

/**
 * «Contactos»: the contacts of the company in the directory (ADR-0057), read when the tab first opens and paged like the list of contacts. Through a role in a product only (§2), and the API
 * decides which contacts and whether with their e-mail.
 */
type ContactStore = ReturnType<typeof createTicketListStore<Contact>>;
const contacts = shallowRef<ContactStore>();
const contactsWanted = computed(() => opened.value.has('contacts'));
watch(
  [companyId, entitled, known, seesTickets, contactsWanted],
  () => {
    if (!entitled.value || !known.value || !seesTickets.value || !contactsWanted.value) {
      contacts.value = undefined;
      return;
    }
    const id = companyId.value;
    contacts.value = createTicketListStore<Contact>((cursor) => {
      const request = contactsRequest({ q: '', companyId: id }, cursor);
      return api<ContactList>(request.url, request.options);
    });
    void contacts.value.load();
  },
  { immediate: true },
);

/** «Configuración», for the platform admin who keeps the registry (ADR-0032): a change reads the company again, and the directory of the product in use, whose names every ticket shows. */
const { refresh: refreshDirectory } = useDirectory();
const submit = useConfigSubmit(() => Promise.all([company.refresh(), refreshDirectory()]));

/**
 * The rows are the inbox's: each named from the directory of its own product, read once per product present; until it is there the status says its category and the assignee a dash.
 * A ticket opens in the «inbox» view, where its detail is, by its id alone (no filter of the inbox applies to it).
 */
const now = useNow();
const productIds = computed(() => (store.value?.state.items ?? []).map((item) => item.productId));
const { lookups } = useProductDirectories(productIds);
const noDirectory = createLookup(EMPTY_DIRECTORY);
const ticketLink = (item: TicketListItem): RouteLocationRaw => ({ path: ticketPath(item.id) });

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
      <FollowButton
        v-if="seesTickets && shown"
        :key="shown.id"
        target="COMPANY"
        :target-id="shown.id"
        :name="shown.name"
      />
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

      <UiState
        v-if="!seesTickets"
        kind="empty"
        data-part="no-membership"
        :title="t('companies.history.noMembership.title')"
        :description="t('companies.history.noMembership.text')"
      />
      <div
        v-if="tab"
        class="company__tabs"
      >
        <UiTabs
          :model-value="tab"
          :tabs="tabs"
          :label="t('companies.tabs.label')"
          @update:model-value="selectTab"
        />
        <section
          v-if="tab === 'tickets'"
          class="company__history"
          role="tabpanel"
          :aria-label="t('companies.tabs.tickets')"
          data-part="company-tickets"
        >
          <UiState
            v-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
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
            <div class="company__tickets">
              <InboxTable
                :items="store.state.items"
                :lookup="noDirectory"
                :lookups="lookups"
                :now="now"
                :selected-id="undefined"
                :ticket-link="ticketLink"
                :label="t('companies.history.title')"
                :products="productList"
                status-fallback="category"
                hide-company
              />
            </div>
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
        <section
          v-else-if="tab === 'contacts'"
          class="company__contacts"
          role="tabpanel"
          :aria-label="t('companies.tabs.contacts')"
          data-part="company-contacts"
        >
          <UiState
            v-if="!contacts || contacts.state.status === 'idle' || contacts.state.status === 'loading'"
            kind="loading"
            :title="t('common.loading')"
          />
          <UiState
            v-else-if="contacts.state.status === 'error'"
            kind="error"
            :code="problemCode(contacts.state.error)"
          >
            <template #actions>
              <UiButton
                variant="secondary"
                @click="contacts.load()"
              >
                {{ t('common.retry') }}
              </UiButton>
            </template>
          </UiState>
          <UiState
            v-else-if="contacts.state.items.length === 0"
            kind="empty"
            :title="t('companies.contacts.empty.title')"
            :description="t('companies.contacts.empty.text')"
          />
          <template v-else>
            <ContactsTable
              :contacts="contacts.state.items"
              :label="t('companies.contacts.title')"
              hide-company
            />
            <div class="company__more">
              <UiState
                v-if="contacts.state.loadMoreError"
                kind="error"
                :code="problemCode(contacts.state.loadMoreError)"
              />
              <UiButton
                v-if="contacts.state.hasMore"
                variant="secondary"
                :busy="contacts.state.loadingMore"
                @click="contacts.loadMore()"
              >
                {{ t('contacts.loadMore') }}
              </UiButton>
              <p
                v-else
                class="company__end"
              >
                {{ t('contacts.end') }}
              </p>
            </div>
          </template>
        </section>
        <section
          v-else-if="tab === 'policies'"
          class="company__sla"
          role="tabpanel"
          :aria-label="t('companies.tabs.policies')"
          data-part="company-sla-policies"
        >
          <p class="cfg-muted">
            {{ t('companies.slaPolicies.description') }}
          </p>
          <UiState
            v-if="policies.error.value"
            kind="error"
            :code="problemCode(policies.error.value)"
          >
            <template #actions>
              <UiButton
                variant="secondary"
                @click="policies.refresh()"
              >
                {{ t('common.retry') }}
              </UiButton>
            </template>
          </UiState>
          <UiState
            v-else-if="!policies.data.value"
            kind="loading"
            :title="t('common.loading')"
          />
          <dl
            v-else
            class="company__policies"
          >
            <div
              v-for="entry in policies.data.value.items"
              :key="entry.productId"
            >
              <dt>{{ entry.productName }}</dt>
              <dd>{{ entry.assigned ? entry.policyName : t('companies.slaPolicies.default', { name: entry.policyName }) }}</dd>
            </div>
          </dl>
          <p v-if="editsSla">
            <NuxtLink
              to="/product/sla"
              data-part="edit-sla"
            >
              {{ t('companies.slaPolicies.edit') }}
            </NuxtLink>
          </p>
        </section>
        <section
          v-else-if="tab === 'tags'"
          class="company__tags"
          role="tabpanel"
          :aria-label="t('companies.tabs.tags')"
          data-part="company-tags"
        >
          <UiState
            v-if="companyTags.error.value"
            kind="error"
            :code="problemCode(companyTags.error.value)"
          >
            <template #actions>
              <UiButton
                variant="secondary"
                @click="companyTags.refresh()"
              >
                {{ t('common.retry') }}
              </UiButton>
            </template>
          </UiState>
          <UiState
            v-else-if="!companyTags.data.value"
            kind="loading"
            :title="t('common.loading')"
          />
          <CompanyTagsPanel
            v-else
            :company-id="companyId"
            :entries="companyTags.data.value.items"
            :lookups="tagLookups"
            :administers="administersTags"
            :submit="submitTags"
          />
        </section>
        <section
          v-else-if="tab === 'settings' && shown"
          role="tabpanel"
          :aria-label="t('companies.tabs.settings')"
          data-part="company-settings"
        >
          <CompanySettings
            :company="shown"
            :submit="submit"
          />
        </section>
      </div>
    </ConfigPage>
  </div>
</template>

<style scoped>
.company__domains {
  margin-bottom: var(--space-4);
}

.company__tabs {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.company__sla {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin-bottom: var(--space-4);
}

.company__sla p {
  margin: 0;
  font-size: var(--text-sm);
}

.company__policies {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

.company__policies > div {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}

.company__policies dt {
  min-width: 10rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.company__policies dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.company__history,
.company__contacts {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

/* The columns of the table give way by the width of the list, as in the inbox. */
.company__tickets {
  container: queue / inline-size;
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
