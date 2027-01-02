<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { Contact, TicketList, TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ContactAcademyCard from '../../components/contacts/ContactAcademyCard.vue';
import InboxTable from '../../components/inbox/InboxTable.vue';
import FollowButton from '../../components/subscriptions/FollowButton.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import { historyQuery } from '../../utils/contacts';
import { useProductDirectories } from '../../composables/useProductDirectories';
import { EMPTY_DIRECTORY, createLookup } from '../../utils/directory';
import { administersProduct, memberOfProduct } from '../../utils/navigation';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';
import { ticketPath } from '../../utils/ticket-links';
import FrozenNotice from '../../components/privacy/FrozenNotice.vue';
import { contactName, isFrozen } from '../../utils/frozen-data';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.contactId === 'string' && UUID.test(route.params.contactId) });

/**
 * One contact of the directory (ADR-0057): their name, their company and, only when the API gave it to this agent, their e-mail; then the history of the tickets the agent may read, in every
 * product they work in (§4: a specialist sees the ones escalated to their teams). Without the e-mail the page has no place for it at all. The name stays out of the title of the document,
 * which the browser keeps in its history. ADR-0140 §1: «Seguir» / «Dejar de seguir» sits in the header. ADR-0170 §10: after the history, what the contact read in the academy of each product where
 * the agent has a role, and, for who administers it, the erasure of what is kept.
 */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const { me, agent, productList } = useWorkspace();
useHead({ title: () => t('contacts.title') });

const contactId = computed(() => String(route.params.contactId));
const entitled = computed(() => agent.value !== undefined && agent.value.memberships.length > 0);
const contact = useAsyncData(() => `contact-${contactId.value}`, () => (entitled.value ? api<Contact>(`/api/contacts/${encodeURIComponent(contactId.value)}`) : Promise.resolve(null)), { watch: [entitled, contactId] });
/** The contact on screen is the one the address names: a page reused from one contact to the next shows nothing of the first while the second loads. */
const shown = computed(() => (contact.data.value?.id.toLowerCase() === contactId.value.toLowerCase() ? contact.data.value : undefined));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: me.error.value === undefined || me.error.value === null ? undefined : problemCode(me.error.value),
    entitled: entitled.value,
    dataError: contact.error.value === undefined || contact.error.value === null ? undefined : problemCode(contact.error.value),
    dataReady: shown.value !== undefined,
  }),
);

/** The products whose academy this agent may be told of, and in which of them they may also erase it. */
const academies = computed(() => {
  const me = agent.value;
  return me === undefined ? [] : productList.value.filter((product) => memberOfProduct(me, product.id)).map(({ id, name }) => ({ id, name, administered: administersProduct(me, id) }));
});

type Store = ReturnType<typeof createTicketListStore<TicketListItem>>;
const store = shallowRef<Store>();
const known = computed(() => shown.value !== undefined);
watch(
  [contactId, entitled, known],
  () => {
    if (!entitled.value || !known.value) {
      store.value = undefined;
      return;
    }
    const id = contactId.value;
    store.value = createTicketListStore<TicketListItem>((cursor) => api<TicketList>('/api/tickets', { query: historyQuery(id, cursor) }));
    void store.value.load();
  },
  { immediate: true },
);

/**
 * The rows are the inbox's: each named from the directory of its own product, read once per product present; until it is there the status says its category and the assignee a dash.
 * A ticket opens in the inbox with the history of this contact beside it (the `customer` filter of the inbox).
 */
const now = useNow();
const productIds = computed(() => (store.value?.state.items ?? []).map((item) => item.productId));
const { lookups } = useProductDirectories(productIds);
const noDirectory = createLookup(EMPTY_DIRECTORY);
const ticketLink = (item: TicketListItem): RouteLocationRaw => ({ path: ticketPath(item.id), query: { customer: contactId.value } });

const retry = (): Promise<unknown> => Promise.all([me.refresh(), contact.refresh()]);
</script>

<template>
  <div class="contact">
    <ConfigPage
      :title="shown ? contactName(shown.displayName, shown, t) : t('contacts.title')"
      product-name=""
      audience="member"
      :breadcrumb="{ label: t('contacts.back'), to: '/contacts' }"
      :state="screen.state"
      :code="screen.state === 'error' ? screen.code : undefined"
      @retry="retry"
    >
      <FollowButton
        v-if="entitled && shown && !isFrozen(shown)"
        :key="shown.id"
        target="CONTACT"
        :target-id="shown.id"
        :name="shown.displayName"
      />
      <FrozenNotice
        v-if="shown"
        :mark="shown"
        of="contact"
      />
      <dl
        v-if="!shown?.contentWithheld"
        class="contact__details"
        data-part="details"
        :aria-label="t('contacts.detail.label')"
      >
        <div v-if="shown?.email !== undefined">
          <dt>{{ t('contacts.detail.email') }}</dt>
          <dd
            class="contact__value"
            data-part="email"
          >
            {{ shown?.email }}
          </dd>
        </div>
        <div>
          <dt>{{ t('contacts.detail.company') }}</dt>
          <dd class="contact__value">
            <NuxtLink
              v-if="shown?.companyId != null && shown.companyName != null"
              data-part="company"
              :to="`/companies/${shown.companyId}`"
            >
              {{ shown.companyName }}
            </NuxtLink>
            <span
              v-else
              class="cfg-muted"
              data-part="no-company"
            >{{ t('contacts.noCompany') }}</span>
          </dd>
        </div>
      </dl>

      <section
        class="contact__history"
        aria-labelledby="contact-history"
      >
        <h2 id="contact-history">
          {{ t('contacts.history.title') }}
        </h2>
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
          :title="t('contacts.history.empty.title')"
          :description="t('contacts.history.empty.text')"
        />
        <template v-else>
          <div class="contact__tickets">
            <InboxTable
              :items="store.state.items"
              :lookup="noDirectory"
              :lookups="lookups"
              :now="now"
              :selected-id="undefined"
              :ticket-link="ticketLink"
              :label="t('contacts.history.title')"
              :products="productList"
              status-fallback="category"
              hide-client
            />
          </div>
          <div class="contact__more">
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
              class="contact__end"
            >
              {{ t('inbox.end') }}
            </p>
          </div>
        </template>
      </section>
      <ContactAcademyCard
        v-if="shown && !shown.contentWithheld"
        :contact-id="shown.id"
        :name="shown.displayName"
        :products="academies"
      />
    </ConfigPage>
  </div>
</template>

<style scoped>
.contact__details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--space-3);
  margin: 0 0 var(--space-4);
}

.contact__details dt {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.contact__value {
  margin: 0;
  overflow-wrap: anywhere;
}

.contact__history {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

/* The columns of the table give way by the width of the list, as in the inbox. */
.contact__tickets {
  container: queue / inline-size;
  min-width: 0;
}

.contact__more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}

.contact__end {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
