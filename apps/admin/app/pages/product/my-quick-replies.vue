<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import QuickReplies from '../../components/quick-replies/QuickReplies.vue';
import { useQuickReplies } from '../../composables/useQuickReplies';
import { memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { memberScreenState } from '../../utils/quick-replies';
import type { QuickReplyOwner } from '../../utils/quick-replies';

const { t } = useI18n();
/**
 * «Mis respuestas rápidas» (ADR-0080 §2, §9): the agent's own quick replies in the product in use. Nobody else sees them, not even the PRODUCT_ADMIN; they are not audited,
 * so there is no history, and they are archived or deleted directly. Every member of the product has the page.
 */
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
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
useHead({ title: () => t('config.quickReplies.personal.title') });
</script>

<template>
  <ConfigPage
    section="replies"
    audience="member"
    :title="t('config.quickReplies.personal.title')"
    :description="t('config.quickReplies.personal.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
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
    />
  </ConfigPage>
</template>
