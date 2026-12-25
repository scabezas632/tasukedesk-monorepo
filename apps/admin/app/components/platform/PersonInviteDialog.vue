<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InvitationProvider, IssuedInvitation } from '../../utils/agent-invitations';
import type { AgentRow } from '../../utils/platform-admin';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';
import InvitationLinkDialog from './InvitationLinkDialog.vue';

/**
 * Inviting a person to link their account (ADR-0069 §10). The link lives in `invitationLink` from the answer of the API until its dialog is left, and nowhere else.
 */
const props = defineProps<{
  row: AgentRow | undefined;
  issueInvitation: (agentId: string, provider: string) => Promise<IssuedInvitation>;
  providers: readonly InvitationProvider[];
  status: 'ready' | 'loading' | 'error';
  error?: string;
}>();
const emit = defineEmits<{ close: []; invited: []; retry: [] }>();
const { t, te } = useI18n();

const busy = ref(false);
const failure = ref<string>();
const provider = ref('');
const providerError = ref<string>();
const options = computed(() => props.providers.map((entry) => ({ value: entry.name, label: entry.label })));
const invitationLink = ref<{ readonly name: string; readonly link: string; readonly expiresAt: string }>();
// Each opened invite dialog is one attempt: an answer that arrives after its dialog was closed or replaced belongs to no dialog on screen, so it neither shows a link nor
// closes, fails or holds the newer one. The invitation it issued is still real, so the list is read again.
let attempt = 0;
watch(
  () => props.row,
  () => {
    attempt += 1;
    busy.value = false;
    provider.value = '';
    providerError.value = undefined;
    failure.value = undefined;
  },
);
async function invite(): Promise<void> {
  const row = props.row;
  if (row === undefined || busy.value) return;
  providerError.value = provider.value === '' ? t('platform.agents.providerRequired') : undefined;
  if (providerError.value !== undefined) return;
  const mine = attempt;
  const current = (): boolean => mine === attempt;
  busy.value = true;
  failure.value = undefined;
  try {
    const issued = await props.issueInvitation(row.id, provider.value);
    if (issued.ok) emit('invited');
    if (!current()) return;
    if (!issued.ok) return void (failure.value = issued.code);
    invitationLink.value = { name: row.name, link: issued.link, expiresAt: issued.expiresAt };
    emit('close');
  } catch {
    if (current()) failure.value = 'UNKNOWN';
  } finally {
    if (current()) busy.value = false;
  }
}
const invitationSeen = (): void => void (invitationLink.value = undefined);
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="t('platform.agents.inviteTitle', { name: row?.name ?? '' })"
    :submit-label="t('platform.agents.inviteSubmit')"
    :busy="busy"
    :error="failure"
    :disabled="status !== 'ready' || options.length === 0"
    @submit="invite"
    @close="emit('close')"
  >
    <p class="cfg-muted">
      {{ t('platform.agents.inviteHint') }}
    </p>
    <p
      v-if="status === 'loading'"
      class="cfg-muted"
      data-part="invite-providers-loading"
    >
      {{ t('platform.agents.providersLoading') }}
    </p>
    <div
      v-else-if="status === 'error'"
      class="providers-error"
      role="alert"
      data-part="invite-providers-error"
    >
      <p>{{ t(problemMessageKey(error ?? 'UNKNOWN', (key) => te(key))) }}</p>
      <UiButton
        variant="secondary"
        data-part="retry-invite-providers"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
    <p
      v-else-if="options.length === 0"
      class="cfg-muted"
      data-part="no-invite-providers"
    >
      {{ t('platform.agents.noInviteProviders') }}
    </p>
    <UiSelect
      v-else
      v-model="provider"
      data-part="invite-provider"
      :label="t('platform.agents.providerLabel')"
      :placeholder="t('platform.agents.providerChoose')"
      :options="options"
      :error="providerError"
    />
  </ConfigDialog>

  <InvitationLinkDialog
    v-if="invitationLink"
    open
    :name="invitationLink.name"
    :link="invitationLink.link"
    :expires-at="invitationLink.expiresAt"
    @done="invitationSeen"
  />
</template>

<style scoped>
.providers-error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  font-weight: 600;
}
</style>
