<script setup lang="ts">
import { ref } from 'vue';
import type { SlackApp } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import { formatDate } from '../../utils/format';

/**
 * ADR-0054 §2-3, the Slack app of a self-hosted installation (presentational): connected or not and to which workspace, the manifest to create the app from, the
 * steps, and a form for the bot token and the app-level token. The tokens are write-only: they leave this form on submit and are never kept here or shown again;
 * they are only replaced or removed. Removing asks first. Without a master key the form is not offered. The parent sends and reads the app again.
 * ADR-0077 §5: once connected, the signing secret of the app (which verifies Slackbot's requests) is pasted the same way, write-only: the panel only says
 * whether one is saved.
 */
const props = withDefaults(defineProps<{ app: SlackApp; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ connect: [value: { botToken: string; appToken: string }]; disconnect: []; saveSigningSecret: [value: string] }>();
const { t, locale } = useI18n();

const botToken = ref('');
const appToken = ref('');
const signingSecret = ref('');
const confirming = ref(false);
const copied = ref<'yes' | 'no'>();
const steps = ['create', 'install', 'botToken', 'appToken', 'paste', 'invite'] as const;

function submit(): void {
  if (botToken.value.trim() === '' || appToken.value.trim() === '') return;
  const value = { botToken: botToken.value.trim(), appToken: appToken.value.trim() };
  botToken.value = '';
  appToken.value = '';
  emit('connect', value);
}
function submitSigningSecret(): void {
  const value = signingSecret.value.trim();
  if (value === '') return;
  signingSecret.value = '';
  emit('saveSigningSecret', value);
}
function disconnect(): void {
  confirming.value = false;
  emit('disconnect');
}
async function copyManifest(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.app.manifest);
    copied.value = 'yes';
  } catch {
    copied.value = 'no';
  }
}
</script>

<template>
  <section
    class="slack"
    aria-labelledby="install-slack"
    data-part="slack"
  >
    <h2 id="install-slack">
      {{ t('slack.app.title') }}
    </h2>
    <p>{{ t('slack.app.optional') }}</p>
    <dl
      v-if="app.connected && app.workspace"
      class="slack__facts"
      data-part="slack-connected"
    >
      <dt>{{ t('slack.app.workspace') }}</dt>
      <dd>{{ app.workspace.teamName || app.workspace.teamId }}</dd>
      <dt v-if="app.connectedAt">
        {{ t('slack.app.connectedAt') }}
      </dt>
      <dd v-if="app.connectedAt">
        {{ formatDate(app.connectedAt, locale) }}
      </dd>
    </dl>
    <p
      v-else
      data-part="slack-not-connected"
    >
      {{ t('slack.app.notConnected') }}
    </p>

    <h3>{{ t('slack.app.stepsTitle') }}</h3>
    <ol
      class="slack__steps"
      data-part="slack-steps"
    >
      <li
        v-for="step in steps"
        :key="step"
      >
        {{ t(`slack.app.steps.${step}`) }}
      </li>
    </ol>
    <div class="slack__manifest">
      <label
        for="slack-manifest"
        class="slack__label"
      >{{ t('slack.app.manifest') }}</label>
      <textarea
        id="slack-manifest"
        class="slack__code"
        data-part="slack-manifest"
        :value="app.manifest"
        rows="12"
        readonly
        spellcheck="false"
      />
      <div class="slack__row">
        <UiButton
          variant="secondary"
          data-part="copy-manifest"
          @click="copyManifest"
        >
          {{ t('slack.app.copyManifest') }}
        </UiButton>
        <span
          v-if="copied"
          role="status"
        >{{ copied === 'yes' ? t('slack.app.copied') : t('slack.app.copyFailed') }}</span>
      </div>
    </div>
    <p
      class="slack__hint"
      data-part="slack-manifest-update"
    >
      {{ t('slack.app.manifestUpdate') }}
    </p>

    <UiNotice
      v-if="!app.sealingAvailable"
      tone="warning"
      data-part="slack-no-sealing"
      silent
    >
      {{ t('slack.app.noSealing') }}
    </UiNotice>
    <form
      v-else
      class="slack__form"
      novalidate
      @submit.prevent="submit"
    >
      <h3>{{ app.connected ? t('slack.app.form.replace') : t('slack.app.form.title') }}</h3>
      <UiInput
        v-model="botToken"
        data-part="bot-token"
        type="password"
        :label="t('slack.app.form.botToken')"
        :hint="t('slack.app.form.botTokenHint')"
        autocomplete="off"
        :maxlength="255"
        required
      />
      <UiInput
        v-model="appToken"
        data-part="app-token"
        type="password"
        :label="t('slack.app.form.appToken')"
        :hint="t('slack.app.form.appTokenHint')"
        autocomplete="off"
        :maxlength="255"
        required
      />
      <p class="slack__hint">
        {{ t('slack.app.form.writeOnly') }}
      </p>
      <div class="slack__row">
        <UiButton
          type="submit"
          data-part="save-slack"
          :busy="busy"
        >
          {{ t('slack.app.form.save') }}
        </UiButton>
        <UiButton
          v-if="app.connected"
          variant="secondary"
          data-part="disconnect-slack"
          :disabled="busy"
          @click="confirming = true"
        >
          {{ t('slack.app.disconnect') }}
        </UiButton>
      </div>
    </form>
    <form
      v-if="app.connected && app.sealingAvailable"
      class="slack__form"
      data-part="signing-secret-form"
      aria-labelledby="slack-signing-secret"
      novalidate
      @submit.prevent="submitSigningSecret"
    >
      <h3 id="slack-signing-secret">
        {{ t('slack.signingSecret.title') }}
      </h3>
      <p>{{ t('slack.signingSecret.text') }}</p>
      <p
        class="slack__hint"
        data-part="signing-secret-state"
      >
        {{ app.signingSecretSaved ? t('slack.signingSecret.saved') : t('slack.signingSecret.missing') }}
      </p>
      <UiInput
        v-model="signingSecret"
        data-part="signing-secret-input"
        type="password"
        :label="t('slack.signingSecret.label')"
        :hint="t('slack.signingSecret.hint')"
        autocomplete="off"
        :maxlength="255"
        required
      />
      <div class="slack__row">
        <UiButton
          type="submit"
          data-part="save-signing-secret"
          :busy="busy"
        >
          {{ app.signingSecretSaved ? t('slack.signingSecret.replace') : t('slack.signingSecret.save') }}
        </UiButton>
      </div>
    </form>
    <slot />
    <UiDialog
      :open="confirming"
      :title="t('slack.app.confirm.title')"
      @close="confirming = false"
    >
      <p>{{ t('slack.app.confirm.text') }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="confirming = false"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-disconnect"
          @click="disconnect"
        >
          {{ t('slack.app.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.slack {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.slack h2 {
  font-size: var(--text-lg);
}

.slack h3 {
  font-size: var(--text-md);
}

.slack__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: 0;
}

.slack__facts dt {
  font-weight: 600;
}

.slack__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.slack__steps {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}

.slack__manifest,
.slack__form {
  display: grid;
  gap: var(--space-2);
}

.slack__label {
  font-weight: 600;
}

.slack__code {
  width: 100%;
  min-width: 0;
  padding: var(--space-2);
  font-family: var(--font-mono); /* a manifest is code: copied as typed */
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  resize: vertical;
}

.slack__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.slack__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
