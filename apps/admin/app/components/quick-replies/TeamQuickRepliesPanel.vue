<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import ConfigPage from '../config/ConfigPage.vue';
import QuickReplies from './QuickReplies.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import { useQuickReplies } from '../../composables/useQuickReplies';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import { administersProduct, memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { forcedInternal, memberScreenState, teamChoices } from '../../utils/quick-replies';
import type { QuickReplyOwner } from '../../utils/quick-replies';

/** The page's title, given by the page that holds the scopes; the description is this scope's. */
defineProps<{ title: string }>();
const { t } = useI18n();
/**
 * The quick replies of a team (ADR-0080 §2, §9): any active member of the team manages them, and so does the PRODUCT_ADMIN, who picks among every team of the product. The
 * scope is every member's: the configuration screens are closed to who does not administer the product, so this one opens once the product's directory is read. A specialist
 * team's replies are always for internal notes.
 */
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
// ADR-0118 §13: the product's custom fields, for the help of `{{ticket.fields.<key>}}` in the editor; none while (or if) the catalog cannot be read.
const fieldCatalog = useTicketFieldCatalog(productId);
const { ready, error: directoryError } = useDirectory();
const { agent } = useWorkspace();
const administers = computed(() => agent.value !== undefined && administersProduct(agent.value, productId.value));
const screen = computed(() =>
  memberScreenState(baseState.value === 'error' ? { state: 'error', code: baseCode.value ?? 'UNKNOWN' } : { state: baseState.value }, {
    member: agent.value !== undefined && memberOfProduct(agent.value, productId.value),
    directoryReady: ready.value,
    directoryError: directoryError.value === undefined || directoryError.value === null ? undefined : problemCode(directoryError.value),
  }),
);

const choices = computed(() => teamChoices(directory.value.teams, agent.value?.teamIds ?? [], administers.value));
const teamId = ref<string>('');
watch(choices, (teams) => {
  if (!teams.some((team) => team.id === teamId.value)) teamId.value = teams[0]?.id ?? '';
}, { immediate: true });
const teamOptions = computed(() => choices.value.map((team) => ({ value: team.id, label: team.name })));
const owner = computed<QuickReplyOwner | undefined>(() => (screen.value.state === 'ready' && teamId.value !== '' ? { scope: 'TEAM', teamId: teamId.value } : undefined));
const replies = useQuickReplies(productId, owner);
const internal = computed(() => owner.value !== undefined && forcedInternal(owner.value, directory.value.teams));

const state = computed(() => {
  if (screen.value.state !== 'ready') return screen.value.state;
  if (owner.value === undefined) return 'ready';
  return replies.status.value === 'error' ? 'error' : replies.status.value === 'ready' ? 'ready' : 'loading';
});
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
    :description="t('config.quickReplies.team.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <template #controls>
      <slot name="controls" />
    </template>
    <UiState
      v-if="choices.length === 0"
      kind="empty"
      :title="t('config.quickReplies.team.noTeams')"
      :description="t('config.quickReplies.team.noTeamsText')"
    />
    <div
      v-else
      class="team-replies"
    >
      <UiSelect
        v-model="teamId"
        class="team-replies__team"
        :label="t('config.quickReplies.team.team')"
        :options="teamOptions"
        data-part="quick-replies-team"
      />
      <QuickReplies
        v-if="productId && owner"
        :key="teamId"
        scope="TEAM"
        :replies="replies.items.value"
        :forced-internal="internal"
        :topics="directory.topics"
        :product-name="productName"
        :agent-name="agent?.displayName ?? ''"
        :history="true"
        :agents="directory.agents"
        :actions="replies.actions"
        :custom-fields="fieldCatalog?.fields"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.team-replies {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.team-replies__team {
  max-width: 24rem;
}
</style>
