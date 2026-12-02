<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PersonalAccessToken } from '@tasuke/sdk';
import ProfileCard from './ProfileCard.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import PersonalAccessTokensSecretDialog from '../platform/PersonalAccessTokensSecretDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import { formatDateTime } from '../../utils/format';
import { cleanKeyLabel } from '../../utils/platform-admin';
import { DEFAULT_EXPIRY, EXPIRY_CHOICES, expiresInDays, tokenState } from '../../utils/personal-access-tokens';
import type { CreatedPersonalAccessToken, ExpiryChoice, NewPersonalAccessToken } from '../../utils/personal-access-tokens';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * ADR-0131 §4: «Tokens de acceso personal», the agent's own credentials for the REST API. One flat row per token: name, state, prefix, creation, expiry, last use and, once revoked, the instant;
 * «Revocar…» asks first. «Crear token» (only while the organization has them on) takes a name and a lifetime, 90 days by default; the token comes back once, in a dialog of its own that is left only
 * after copying it, and this card keeps it nowhere else. With the organization's switch off the card says so and still lists and revokes what exists. The page owns the calls.
 */
const props = defineProps<{
  tokens: readonly PersonalAccessToken[] | undefined;
  /** Whether the organization lets its agents create tokens now (`enabled` of the list). */
  enabled: boolean;
  failed: boolean;
  status?: string | undefined;
  createToken: (input: NewPersonalAccessToken) => Promise<CreatedPersonalAccessToken>;
  revoke: (token: PersonalAccessToken) => Promise<Outcome>;
}>();
const emit = defineEmits<{ retry: []; created: [name: string] }>();
const { t, locale } = useI18n();

const now = Date.now();
const when = (iso: string): string => formatDateTime(iso, locale.value);
const rows = computed(() => (props.tokens ?? []).map((token) => ({ token, state: tokenState(token, now) })));

// Creating. The token lives in `secret`, from the answer of the API until the dialog is left, and nowhere else.
const creating = ref(false);
const busy = ref(false);
const failure = ref<string>();
const name = ref('');
const expiry = ref<ExpiryChoice>(DEFAULT_EXPIRY);
const nameError = ref<string>();
const secret = ref<{ readonly name: string; readonly token: string }>();
const expiryOptions = computed(() => EXPIRY_CHOICES.map((choice) => ({ value: choice, label: t(`profile.personalAccessTokens.createDialog.expiry.${choice}`) })));

function openCreate(): void {
  name.value = '';
  expiry.value = DEFAULT_EXPIRY;
  nameError.value = failure.value = undefined;
  creating.value = true;
}

async function create(): Promise<void> {
  if (busy.value) return;
  const cleaned = cleanKeyLabel(name.value);
  nameError.value = cleaned.ok ? undefined : t(cleaned.reason === 'EMPTY' ? 'profile.personalAccessTokens.createDialog.nameEmpty' : 'profile.personalAccessTokens.createDialog.nameTooLong');
  if (!cleaned.ok) return;
  busy.value = true;
  failure.value = undefined;
  try {
    const created = await props.createToken({ name: cleaned.value, expiresInDays: expiresInDays(expiry.value) });
    if (!created.ok) {
      if (created.fields.some((field) => field.pointer === '/name')) nameError.value = t('profile.personalAccessTokens.createDialog.nameInvalid');
      else failure.value = created.code;
      return;
    }
    secret.value = { name: cleaned.value, token: created.token };
    creating.value = false;
    emit('created', cleaned.value);
  } finally {
    busy.value = false;
  }
}
const secretSeen = (): void => void (secret.value = undefined);

// Revoking.
const confirming = ref<PersonalAccessToken>();
const revoking = ref(false);
/** The revocation was refused and can be tried again. */
const refused = ref(false);

function ask(token: PersonalAccessToken): void {
  refused.value = false;
  confirming.value = token;
}

async function confirmRevoke(): Promise<void> {
  const token = confirming.value;
  if (token === undefined || revoking.value) return;
  revoking.value = true;
  refused.value = false;
  let done: Outcome;
  try {
    done = await props.revoke(token);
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
    part="personal-access-tokens"
    :title="t('profile.personalAccessTokens.title')"
    :purpose="t('profile.personalAccessTokens.purpose')"
    :status="status"
  >
    <template
      v-if="enabled"
      #action
    >
      <UiButton
        data-part="create-token"
        aria-haspopup="dialog"
        @click="openCreate"
      >
        {{ t('profile.personalAccessTokens.create') }}
      </UiButton>
    </template>
    <p
      class="tokens__help"
      data-part="token-help"
    >
      {{ t('profile.personalAccessTokens.help') }}
    </p>
    <UiNotice
      v-if="!enabled && !failed && tokens !== undefined"
      tone="info"
      data-part="tokens-disabled"
    >
      {{ t('profile.personalAccessTokens.disabled') }}
    </UiNotice>
    <UiNotice
      v-if="failed"
      tone="error"
      data-part="tokens-failed"
    >
      {{ t('profile.personalAccessTokens.loadFailed') }}
      <UiButton
        variant="secondary"
        data-part="tokens-retry"
        @click="emit('retry')"
      >
        {{ t('profile.personalAccessTokens.retry') }}
      </UiButton>
    </UiNotice>
    <ul
      v-else-if="rows.length > 0"
      class="tokens"
    >
      <li
        v-for="{ token, state } in rows"
        :key="token.id"
        class="token"
        data-part="token"
        :data-token="token.id"
      >
        <span class="token__words">
          <span class="token__title">
            <strong
              class="token__name"
              data-part="token-name"
            >{{ token.name }}</strong>
            <span
              class="cfg-tag"
              :class="{ 'cfg-tag--archived': state !== 'active' }"
              data-part="token-state"
            >{{ t(`profile.personalAccessTokens.state.${state}`) }}</span>
          </span>
          <span
            class="token__note"
            data-part="token-prefix"
          >{{ t('profile.personalAccessTokens.prefix', { prefix: token.prefix }) }}</span>
          <span
            class="token__note"
            data-part="token-created"
          >
            <time :datetime="token.createdAt">{{ t('profile.personalAccessTokens.createdOn', { when: when(token.createdAt) }) }}</time>
          </span>
          <span
            class="token__note"
            data-part="token-expiry"
          >
            <time
              v-if="token.expiresAt !== null"
              :datetime="token.expiresAt"
            >{{ t('profile.personalAccessTokens.expiresOn', { when: when(token.expiresAt) }) }}</time>
            <template v-else>{{ t('profile.personalAccessTokens.neverExpires') }}</template>
          </span>
          <span
            class="token__note"
            data-part="token-last-used"
          >{{ t('profile.personalAccessTokens.lastUsed', { when: token.lastUsedAt === null ? t('profile.personalAccessTokens.neverUsed') : when(token.lastUsedAt) }) }}</span>
          <span
            v-if="token.revokedAt !== null"
            class="token__note"
            data-part="token-revoked"
          >
            <time :datetime="token.revokedAt">{{ t('profile.personalAccessTokens.revokedOn', { when: when(token.revokedAt) }) }}</time>
          </span>
        </span>
        <UiButton
          v-if="state !== 'revoked'"
          variant="secondary"
          data-part="revoke-token"
          aria-haspopup="dialog"
          :aria-label="t('profile.personalAccessTokens.revoke.actionOf', { name: token.name })"
          @click="ask(token)"
        >
          {{ t('profile.personalAccessTokens.revoke.action') }}
        </UiButton>
      </li>
    </ul>
    <p
      v-else-if="tokens !== undefined && enabled"
      class="token__note"
      data-part="tokens-empty"
    >
      {{ t('profile.personalAccessTokens.empty') }}
    </p>

    <!-- Mounted only while it is open: its fields are not on the page the rest of the time. -->
    <ConfigDialog
      v-if="creating"
      open
      :title="t('profile.personalAccessTokens.createDialog.title')"
      :submit-label="t('profile.personalAccessTokens.createDialog.submit')"
      :busy="busy"
      :error="failure"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="name"
        data-part="token-name-input"
        :label="t('profile.personalAccessTokens.createDialog.nameLabel')"
        :hint="t('profile.personalAccessTokens.createDialog.nameHint')"
        :maxlength="100"
        required
        :error="nameError"
      />
      <UiSelect
        v-model="expiry"
        data-part="token-expiry-input"
        :label="t('profile.personalAccessTokens.createDialog.expiryLabel')"
        :options="expiryOptions"
      />
      <UiNotice
        v-if="expiry === 'never'"
        tone="warning"
        data-part="never-warning"
      >
        {{ t('profile.personalAccessTokens.createDialog.neverWarning') }}
      </UiNotice>
    </ConfigDialog>

    <PersonalAccessTokensSecretDialog
      v-if="secret"
      open
      :name="secret.name"
      :secret="secret.token"
      @done="secretSeen"
    />

    <ConfigDialog
      :open="confirming !== undefined"
      :title="t('profile.personalAccessTokens.revoke.title', { name: confirming?.name ?? '' })"
      :submit-label="t('profile.personalAccessTokens.revoke.submit')"
      :busy="revoking"
      @submit="confirmRevoke"
      @close="confirming = undefined"
    >
      <p>{{ t('profile.personalAccessTokens.revoke.text') }}</p>
      <UiNotice
        v-if="refused"
        tone="error"
        data-part="revoke-refused"
      >
        {{ t('profile.personalAccessTokens.revoke.failed') }}
      </UiNotice>
    </ConfigDialog>
  </ProfileCard>
</template>

<style scoped>
.tokens {
  margin: 0;
  padding: 0;
  list-style: none;
}

.tokens__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* A flat row (the Flat Row Rule), like «IAs conectadas»: a line between rows, no shadow, no lift; the button stands apart from the words. */
.token {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-5);
  min-height: var(--tap);
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--color-line);
}

.token:last-child {
  border-bottom: 0;
}

.token__words {
  display: flex;
  flex: 1 1 15rem;
  flex-direction: column;
  min-width: 0;
}

.token__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

.token__title .cfg-tag {
  margin-inline-start: 0;
}

.token__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.token__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
