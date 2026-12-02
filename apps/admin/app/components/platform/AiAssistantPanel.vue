<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { McpClientStanding } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import AiAssistantMark from './AiAssistantMark.vue';
import AiAssistantManualConfig from './AiAssistantManualConfig.vue';
import AiAssistantMcpRemoteGuide from './AiAssistantMcpRemoteGuide.vue';
import AiAssistantState from './AiAssistantState.vue';
import InstallationCopyField from '../installation/InstallationCopyField.vue';
import { aiAssistantDisableKey, aiAssistantDisplayState, aiAssistantText, connectsByAddress, isLocalAppClient, manualConfigOf, thirdPartyKey } from '../../utils/ai-assistants';
import { formatDate } from '../../utils/format';
import type { AiAssistantText } from '../../utils/ai-assistants';

/**
 * ADR-0103 §6 and ADR-0077 §9: one AI assistant's page. Checking «Permitir que … consulte Tasuke Desk» opens the fixed notice that its provider is a third
 * party, and only «Aceptar y habilitar» enables it (the change is recorded with who accepted it). Unchecking asks first in a dialog, «Deshabilitar y revocar»:
 * the client stops at its next call. Slackbot needs the organization's Slack app: without it the box is disabled and says why, with the way to connect it;
 * enabled while Slack is gone it stays enabled, says so, and can always be disabled. The page owns the calls; this panel says what was chosen.
 * A client each agent connects by the organization's MCP address (Claude, ADR-0103 §9; ChatGPT, Cursor and Gemini, ADR-0132 §1; mcp-remote, ADR-0133, which also has its own third-party notice and its requirements) shows that address to copy once it is enabled (`mcpUrl`, from the BFF's known
 * origin of the panel, never the browser's address), and its disable dialog says that the agents' authorizations are revoked too (§6).
 * ADR-0104 §8: the enable notice also names the products that already have a kind of ticket content turned on (`productsWithContent`), which the client will
 * receive once the organization gives it the permission of that kind. When some of them could not be read (`productsWithContentUnknown`) it says so, and the
 * enable is still possible.
 */
const props = defineProps<{ standing: McpClientStanding; busy: boolean; selfHosted: boolean; updatedAt: string | null; mcpUrl?: string; productsWithContent?: readonly string[]; productsWithContentUnknown?: boolean }>();
const emit = defineEmits<{ enable: []; disable: [] }>();
const { t, te, locale } = useI18n();

const text = (part: AiAssistantText): string => aiAssistantText(t, te, props.standing.client, part);
const names = computed(() => ({ client: text('name'), provider: text('provider') }));
const productsWithContentText = computed(() =>
  props.productsWithContent === undefined || props.productsWithContent.length === 0 ? undefined : new Intl.ListFormat(locale.value, { type: 'conjunction' }).format([...props.productsWithContent]),
);
const state = computed(() => aiAssistantDisplayState(props.standing));
/** The dialog's sentence: a client that holds the agents' grants says they are revoked, any other that there is none to revoke. */
const disableText = computed(() => t(aiAssistantDisableKey(props.standing.client), names.value));
const address = computed(() => (connectsByAddress(props.standing.client) && props.standing.enabled && props.mcpUrl ? props.mcpUrl : undefined));

/** ADR-0132 §3, ADR-0133 §3: Cursor, Gemini CLI and mcp-remote (Claude Desktop) also get their public client id and the configuration to paste, beside the address. */
const manual = computed(() => (address.value ? manualConfigOf(props.standing, address.value) : undefined));

/** The third-party notice is open: the box reads checked, nothing is enabled until it is accepted. */
const accepting = ref(false);
const disabling = ref(false);
/** Redraws the box when a choice is refused or asked about, so it shows the state the organization has, not the click. */
const redraw = ref(0);
const checked = computed(() => props.standing.enabled || accepting.value);
const blocked = computed(() => state.value === 'unavailable');
/** ADR-0077 §5: Slack is connected but the signing secret of its app is not saved; it is pasted in «Instalación › Slack». */
const secretMissing = computed(() => props.standing.unavailableReason === 'SLACK_SIGNING_SECRET_MISSING');

watch(
  () => props.standing.enabled,
  () => {
    accepting.value = false;
    disabling.value = false;
  },
);
// A choice the API refused because what the client needs is gone (read again by the page) closes the notice it opened.
watch(blocked, (now) => {
  if (now) accepting.value = false;
});

function choose(value: boolean): void {
  redraw.value += 1;
  if (value) accepting.value = !props.standing.enabled;
  else if (accepting.value) accepting.value = false;
  else if (props.standing.enabled) disabling.value = true;
}
</script>

<template>
  <section
    class="cfg-card assistant"
    data-part="assistant-panel"
    :data-client="standing.client"
  >
    <div class="assistant__head">
      <AiAssistantMark
        :client="standing.client"
        :name="names.client"
      />
      <div class="assistant__title">
        <h2>{{ names.client }}</h2>
        <p class="assistant__line">
          {{ text('detail') }}
        </p>
      </div>
      <AiAssistantState :standing="standing" />
    </div>

    <UiNotice
      v-if="blocked && secretMissing"
      tone="warning"
      silent
      :title="t('aiAssistants.signingSecretMissing.title')"
      data-part="assistant-signing-secret-missing"
    >
      {{ t('aiAssistants.signingSecretMissing.text', names) }}
      <template
        v-if="selfHosted"
        #actions
      >
        <UiButton
          variant="secondary"
          href="/platform/installation/slack"
          data-part="assistant-save-signing-secret"
        >
          {{ t('aiAssistants.slackMissing.link') }}
        </UiButton>
      </template>
    </UiNotice>
    <UiNotice
      v-else-if="blocked"
      tone="warning"
      silent
      :title="t('aiAssistants.slackMissing.title')"
      data-part="assistant-slack-missing"
    >
      {{ t(selfHosted ? 'aiAssistants.slackMissing.text' : 'aiAssistants.slackMissing.hosted', names) }}
      <template
        v-if="selfHosted"
        #actions
      >
        <UiButton
          variant="secondary"
          href="/platform/installation/slack"
          data-part="assistant-connect-slack"
        >
          {{ t('aiAssistants.slackMissing.link') }}
        </UiButton>
      </template>
    </UiNotice>
    <UiNotice
      v-if="state === 'enabledDisconnected' && secretMissing"
      tone="warning"
      silent
      :title="t('aiAssistants.signingSecretGone.title')"
      data-part="assistant-signing-secret-gone"
    >
      {{ t('aiAssistants.signingSecretGone.text', names) }}
    </UiNotice>
    <UiNotice
      v-else-if="state === 'enabledDisconnected'"
      tone="warning"
      silent
      :title="t('aiAssistants.slackDisconnected.title')"
      data-part="assistant-slack-disconnected"
    >
      {{ t('aiAssistants.slackDisconnected.text', names) }}
    </UiNotice>

    <UiCheckbox
      :key="redraw"
      data-part="assistant-allow"
      :label="t('aiAssistants.allow', names)"
      :model-value="checked"
      :disabled="busy || blocked"
      @update:model-value="choose"
    />

    <UiNotice
      v-if="accepting && !standing.enabled"
      tone="warning"
      :title="t(thirdPartyKey(standing.client, 'title'), names)"
      data-part="assistant-third-party"
    >
      {{ t(thirdPartyKey(standing.client, 'text'), names) }}
      <p
        v-if="productsWithContentText"
        class="assistant__line"
        data-part="assistant-products-with-content"
      >
        {{ t('aiAssistants.thirdParty.productsWithContent', { ...names, products: productsWithContentText }) }}
      </p>
      <p
        v-if="productsWithContentUnknown"
        class="assistant__line"
        data-part="assistant-products-with-content-unknown"
      >
        {{ t('aiAssistants.thirdParty.productsWithContentUnknown') }}
      </p>
      <template #actions>
        <UiButton
          data-part="assistant-accept"
          :busy="busy"
          :disabled="busy"
          @click="emit('enable')"
        >
          {{ t('aiAssistants.thirdParty.accept') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="assistant-accept-cancel"
          :disabled="busy"
          @click="accepting = false"
        >
          {{ t('aiAssistants.thirdParty.cancel') }}
        </UiButton>
      </template>
    </UiNotice>

    <div
      v-if="address"
      class="assistant__address"
      data-part="assistant-mcp-url"
    >
      <p class="assistant__address-label">
        {{ t('aiAssistants.mcpUrl.label') }}
      </p>
      <InstallationCopyField
        :label="t('aiAssistants.mcpUrl.label')"
        :value="address"
      />
      <p class="assistant__line">
        {{ t(isLocalAppClient(standing.client) ? 'aiAssistants.mcpUrl.hintLocalApp' : 'aiAssistants.mcpUrl.hint', names) }}
      </p>
    </div>

    <AiAssistantManualConfig
      v-if="manual"
      :config="manual"
    />

    <AiAssistantMcpRemoteGuide v-if="isLocalAppClient(standing.client)" />

    <UiNotice
      v-if="updatedAt"
      tone="fact"
      silent
      data-part="assistant-updated"
    >
      {{ t('aiAssistants.updatedAt', { date: formatDate(updatedAt, locale) }) }}
    </UiNotice>

    <UiDialog
      :open="disabling"
      :title="t('aiAssistants.disable.title', names)"
      @close="disabling = false"
    >
      <p data-part="assistant-disable-text">
        {{ disableText }}
      </p>
      <template #footer>
        <UiButton
          variant="secondary"
          data-part="assistant-disable-cancel"
          :disabled="busy"
          @click="disabling = false"
        >
          {{ t('aiAssistants.disable.cancel') }}
        </UiButton>
        <UiButton
          data-part="assistant-disable-confirm"
          :busy="busy"
          :disabled="busy"
          @click="emit('disable')"
        >
          {{ t('aiAssistants.disable.confirm') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.assistant {
  display: grid;
  gap: var(--space-4);
  justify-items: start;
}

.assistant__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: flex-start;
  width: 100%;
}

.assistant__title {
  display: grid;
  flex: 1 1 16rem;
  gap: var(--space-1);
}

.assistant__title h2 {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-lg);
}

.assistant__line {
  margin: 0;
  color: var(--color-ink-muted);
}

.assistant__address {
  display: grid;
  gap: var(--space-2);
  width: 100%;
}

.assistant__address-label {
  margin: 0;
  font-weight: 700;
}
</style>
