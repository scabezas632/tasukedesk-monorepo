<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../config/ConfigPage.vue';
import QuickReplies from './QuickReplies.vue';
import { useQuickReplies } from '../../composables/useQuickReplies';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import { memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { memberScreenState } from '../../utils/quick-replies';
import type { QuickReplyOwner } from '../../utils/quick-replies';

/** The page's title, given by the page that holds the scopes; the description is this scope's. */
defineProps<{ title: string }>();
const { t } = useI18n();
/**
 * «Mis respuestas rápidas» (ADR-0080 §2, §9): the agent's own quick replies in the product in use. Nobody else sees them, not even the PRODUCT_ADMIN; they are not audited,
 * so there is no history, and they are archived or deleted directly. Every member of the product has this scope.
 */
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
// ADR-0118 §13: the product's custom fields, for the help of `{{ticket.fields.<key>}}` in the editor; none while (or if) the catalog cannot be read.
const fieldCatalog = useTicketFieldCatalog(productId);
const { ready, error: directoryError } = useDirectory();
const { agent } = useWorkspace();
const screen = computed(() =>
  memberScreenState(baseState.value === 'error' ? { state: 'error', code: baseCode.value ?? 'UNKNOWN' } : { state: baseState.value }, {
    member: agent.value !== undefined && memberOfProduct(agent.value, productId.value),
    directoryReady: ready.value,
    directoryError: directoryError.value === undefined || directoryError.value === null ? undefined : problemCode(directoryError.value),
  }),
);
const owner = computed<QuickReplyOwner | undefined>(() => (screen.value.state === 'ready' ? { scope: 'PERSONAL' } : undefined));
const replies = useQuickReplies(productId, owner);

const state = computed(() => (screen.value.state !== 'ready' ? screen.value.state : replies.status.value === 'error' ? 'error' : replies.status.value === 'ready' ? 'ready' : 'loading'));
const code = computed(() => (screen.value.state === 'error' ? screen.value.code : replies.status.value === 'error' ? replies.code.value : undefined));
const retryAll = async (): Promise<void> => {
  await retry();
  await replies.refresh();
};
</script>

<template>
  <ConfigPage
    section="replies"
    audience="member"
    :title="title"
    :description="t('config.quickReplies.personal.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <template #controls>
      <slot name="controls" />
    </template>
    <QuickReplies
      v-if="productId"
      scope="PERSONAL"
      :replies="replies.items.value"
      :forced-internal="false"
      :topics="directory.topics"
      :product-name="productName"
      :agent-name="agent?.displayName ?? ''"
      :history="false"
      :agents="directory.agents"
      :actions="replies.actions"
      :custom-fields="fieldCatalog?.fields"
    />
  </ConfigPage>
</template>
