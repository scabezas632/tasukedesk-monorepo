<script setup lang="ts">
import { computed } from 'vue';
import type { MailboxList } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import MailboxesPanel from '../../components/config/MailboxesPanel.vue';
import type { MailboxProduct } from '../../utils/mailboxes';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('mailboxes.title') });

// The administrator of the organization (ADR-0048 §2): every mailbox, the default one included. Nothing is asked of the API for anyone else, and the API still decides every call.
const { me, agent } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);
const mailboxes = useAsyncData('mailboxes', () => (entitled.value ? api<MailboxList>('/api/mailboxes') : Promise.resolve(null)), { watch: [entitled] });
const catalog = useAsyncData('platform-products', () => (entitled.value ? api<{ items: MailboxProduct[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(mailboxes.error.value) ?? failure(catalog.error.value),
    dataReady: mailboxes.data.value !== null && mailboxes.data.value !== undefined && catalog.data.value !== null && catalog.data.value !== undefined,
  }),
);
const submit = useConfigSubmit(() => mailboxes.refresh());
const connect = useMailboxConnect();
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? mailboxes.refresh() : undefined, entitled.value ? catalog.refresh() : undefined]);
</script>

<template>
  <ConfigPage
    :title="t('mailboxes.title')"
    :description="t('mailboxes.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <MailboxesPanel
      :mailboxes="mailboxes.data.value?.items ?? []"
      :products="catalog.data.value?.items ?? []"
      :allow-default="true"
      :can-register="true"
      :submit="submit"
      :connect="connect"
    />
  </ConfigPage>
</template>
