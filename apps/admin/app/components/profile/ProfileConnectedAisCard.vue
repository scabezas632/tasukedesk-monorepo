<script setup lang="ts">
import { ref } from 'vue';
import type { OwnMcpGrant } from '@tasuke/sdk';
import ProfileCard from './ProfileCard.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import InstallationCopyField from '../installation/InstallationCopyField.vue';
import AiAssistantMark from '../platform/AiAssistantMark.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { mcpClientDisplayName } from '../../utils/ai-assistants';
import { formatDateTime } from '../../utils/format';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * ADR-0103 §7: «IAs conectadas», the AI clients the agent authorized to read as them (their OAuth grants). One flat row per grant: the client's mark and name (the entry of
 * the closed list: Claude, Claude Code), when it was connected and when the client last renewed its access, and «Revocar…», with a confirmation first; revoking cuts the
 * next call of that client at once. Slackbot is never here: the organization enables it, and its identity comes from Slack, not from a grant of the agent. Without a grant,
 * the organization's MCP address to connect one.
 */
const props = defineProps<{
  grants: readonly OwnMcpGrant[] | undefined;
  failed: boolean;
  mcpUrl?: string | undefined;
  status?: string | undefined;
  revoke: (grant: OwnMcpGrant) => Promise<Outcome>;
}>();
const emit = defineEmits<{ retry: [] }>();
const { t, te, locale } = useI18n();
/** ADR-0133 §1: the name of a grant's client: mcp-remote in the panel's language, any other the API's. */
const nameOf = (grant: Pick<OwnMcpGrant, 'client' | 'clientName'>): string => mcpClientDisplayName(t, te, grant.client, grant.clientName);

const confirming = ref<OwnMcpGrant | undefined>();
const revoking = ref(false);
/** The revocation was refused and can be tried again; one the profile page settles itself (a grant already gone) never comes back as refused. */
const refused = ref(false);

function ask(grant: OwnMcpGrant): void {
  refused.value = false;
  confirming.value = grant;
}

async function confirmRevoke(): Promise<void> {
  const grant = confirming.value;
  if (grant === undefined) return;
  revoking.value = true;
  refused.value = false;
  let done: Outcome;
  try {
    done = await props.revoke(grant);
  } catch {
    done = { ok: false, code: 'UNKNOWN' }; // a revocation that threw (it should answer an outcome) can be tried again, never leaves the dialog busy
  } finally {
    revoking.value = false;
  }
  if (done.ok) {
    confirming.value = undefined;
    return;
  }
  refused.value = true;
}
</script>

<template>
  <ProfileCard
    part="connected-ais"
    :title="t('profile.connectedAis.title')"
    :purpose="t('profile.connectedAis.purpose')"
    :status="status"
  >
    <UiNotice
      v-if="failed"
      tone="error"
      data-part="connected-ais-failed"
    >
      {{ t('profile.connectedAis.loadFailed') }}
      <UiButton
        variant="secondary"
        data-part="connected-ais-retry"
        @click="emit('retry')"
      >
        {{ t('profile.connectedAis.retry') }}
      </UiButton>
    </UiNotice>
    <ul
      v-else-if="grants !== undefined && grants.length > 0"
      class="connected-ais"
    >
      <li
        v-for="grant in grants"
        :key="grant.id"
        class="connected-ai"
        data-part="connected-ai"
        :data-grant="grant.id"
      >
        <AiAssistantMark
          :client="grant.client"
          :name="nameOf(grant)"
        />
        <span class="connected-ai__words">
          <strong
            class="connected-ai__name"
            data-part="connected-ai-name"
          >{{ nameOf(grant) }}</strong>
          <span
            class="connected-ai__note"
            data-part="connected-at"
          >
            <time :datetime="grant.connectedAt">{{ t('profile.connectedAis.connectedAt', { when: formatDateTime(grant.connectedAt, locale) }) }}</time>
          </span>
          <span
            class="connected-ai__note"
            data-part="last-active"
          >
            <time
              v-if="grant.lastActiveAt !== null"
              :datetime="grant.lastActiveAt"
            >{{ t('profile.connectedAis.lastActive', { when: formatDateTime(grant.lastActiveAt, locale) }) }}</time>
            <template v-else>{{ t('profile.connectedAis.noActivity') }}</template>
          </span>
        </span>
        <UiButton
          variant="secondary"
          data-part="revoke-connected-ai"
          aria-haspopup="dialog"
          @click="ask(grant)"
        >
          {{ t('profile.connectedAis.revoke.action') }}
        </UiButton>
      </li>
    </ul>
    <div
      v-else-if="grants !== undefined"
      class="connected-ais__empty"
      data-part="connected-ais-empty"
    >
      <p>{{ t('profile.connectedAis.empty') }}</p>
      <template v-if="mcpUrl">
        <p class="connected-ai__note">
          {{ t('profile.connectedAis.emptyHint') }}
        </p>
        <InstallationCopyField
          :label="t('profile.connectedAis.mcpUrl')"
          :value="mcpUrl"
        />
      </template>
    </div>
    <ConfigDialog
      :open="confirming !== undefined"
      :title="t('profile.connectedAis.revoke.title', { client: confirming === undefined ? '' : nameOf(confirming) })"
      :submit-label="t('profile.connectedAis.revoke.submit')"
      :busy="revoking"
      @submit="confirmRevoke"
      @close="confirming = undefined"
    >
      <p>{{ t('profile.connectedAis.revoke.text', { client: confirming === undefined ? '' : nameOf(confirming) }) }}</p>
      <UiNotice
        v-if="refused"
        tone="error"
        data-part="revoke-refused"
      >
        {{ t('profile.connectedAis.revoke.failed') }}
      </UiNotice>
    </ConfigDialog>
  </ProfileCard>
</template>

<style scoped>
.connected-ais {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A flat row (the Flat Row Rule), like «Acceso»: a line between rows, no shadow, no lift; the button stands apart from the words. */
.connected-ai {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-5);
  min-height: var(--tap);
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--color-line);
}

.connected-ai:last-child {
  border-bottom: 0;
}

.connected-ai__words {
  display: flex;
  flex: 1 1 15rem;
  flex-direction: column;
  min-width: 0;
}

.connected-ai__name {
  font-weight: 600;
}

.connected-ai__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.connected-ais__empty {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
