<script setup lang="ts">
import { computed, ref } from 'vue';
import ProfileCard from './ProfileCard.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import { formatDateTime } from '../../utils/format';
import type { IdentityRow } from '../../utils/profile';
import { unlinkRefusalKey } from '../../utils/profile';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * ADR-0102 §4: the accounts the agent signs in with. One flat row per identity, by its provider's name (never a subject) and when the agent last signed in with it (§4.2: date
 * and time in the agent's zone, or «Sin ingresos registrados» when none was recorded), with «Gestionar en …» when the provider has a
 * management page and «Desvincular…» (a confirmation first) for any but the current session's, which says why it stays. «Vincular otra cuenta» sends the browser to the
 * chosen provider; the outcome comes back in the address and the page says it. No password, MFA or recovery: Tasuke Desk keeps none (ADR-0011).
 */
const props = defineProps<{
  rows: readonly IdentityRow[];
  linkable: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  status?: string | undefined;
  outcome?: { readonly tone: 'success' | 'error'; readonly key: string } | undefined;
  unlink: (provider: string) => Promise<Outcome>;
  startLink: (provider: string) => Promise<Outcome>;
}>();
const { t, te, locale } = useI18n();

const confirming = ref<IdentityRow | undefined>();
const unlinking = ref(false);
const unlinkRefusal = ref<string | undefined>();
/** A refusal that names the current session is said on its row, in the same words as the current one's. */
const refusedRows = ref<Record<string, string>>({});

async function confirmUnlink(): Promise<void> {
  const row = confirming.value;
  if (row === undefined) return;
  unlinking.value = true;
  unlinkRefusal.value = undefined;
  const done = await props.unlink(row.provider);
  unlinking.value = false;
  if (done.ok) {
    confirming.value = undefined;
    return;
  }
  const key = unlinkRefusalKey(done.code);
  if (key === 'profile.access.current') {
    confirming.value = undefined;
    refusedRows.value = { ...refusedRows.value, [row.provider]: key };
    return;
  }
  unlinkRefusal.value = key;
}

const linking = ref(false);
const linkChoice = ref('');
const linkBusy = ref(false);
const linkRefusal = ref<string | undefined>();
const linkOptions = computed(() => props.linkable.map((provider) => ({ value: provider.name, label: provider.label })));
function openLink(): void {
  linkChoice.value = props.linkable[0]?.name ?? '';
  linkRefusal.value = undefined;
  linking.value = true;
}
async function submitLink(): Promise<void> {
  if (linkChoice.value === '') return;
  linkBusy.value = true;
  const started = await props.startLink(linkChoice.value);
  linkBusy.value = false;
  if (started.ok) return; // the browser is on its way to the provider
  const key = `profile.access.link.outcome.${started.code}`;
  linkRefusal.value = te(key) ? key : 'profile.access.link.outcome.UNKNOWN';
}
</script>

<template>
  <ProfileCard
    part="access"
    :title="t('profile.access.title')"
    :purpose="t('profile.access.purpose')"
    :status="status"
  >
    <template #action>
      <UiButton
        variant="secondary"
        data-part="link-account"
        aria-haspopup="dialog"
        @click="openLink"
      >
        {{ t('profile.access.link.action') }}
      </UiButton>
    </template>
    <UiNotice
      v-if="outcome !== undefined"
      :tone="outcome.tone"
      data-part="link-outcome"
    >
      {{ t(outcome.key) }}
    </UiNotice>
    <ul class="identities">
      <li
        v-for="row in rows"
        :key="row.provider"
        class="identity-row"
        data-part="identity"
        :data-provider="row.provider"
      >
        <span class="identity-row__words">
          <strong class="identity-row__name">{{ row.label }}</strong>
          <span
            class="identity-row__note"
            data-part="last-sign-in"
          >
            <time
              v-if="row.lastSignInAt !== undefined"
              :datetime="row.lastSignInAt"
            >{{ t('profile.access.lastSignIn', { when: formatDateTime(row.lastSignInAt, locale) }) }}</time>
            <template v-else>{{ t('profile.access.noSignIns') }}</template>
          </span>
          <span
            v-if="row.current || refusedRows[row.provider] !== undefined"
            class="identity-row__note"
            data-part="current"
          >{{ t('profile.access.current') }}</span>
          <span
            v-else-if="row.manageUrl === undefined"
            class="identity-row__note"
          >{{ t('profile.access.managedHint', { provider: row.label }) }}</span>
        </span>
        <a
          v-if="row.manageUrl !== undefined"
          class="identity-row__manage"
          :href="row.manageUrl"
          target="_blank"
          rel="noopener noreferrer"
          data-part="manage"
        >{{ t('profile.access.manage', { provider: row.label }) }}</a>
        <UiButton
          v-if="row.canUnlink && refusedRows[row.provider] === undefined"
          variant="secondary"
          data-part="unlink"
          aria-haspopup="dialog"
          @click="confirming = row; unlinkRefusal = undefined"
        >
          {{ t('profile.access.unlink.action') }}
        </UiButton>
      </li>
    </ul>
    <ConfigDialog
      :open="confirming !== undefined"
      :title="t('profile.access.unlink.title', { provider: confirming?.label ?? '' })"
      :submit-label="t('profile.access.unlink.submit')"
      :busy="unlinking"
      @submit="confirmUnlink"
      @close="confirming = undefined"
    >
      <p>{{ t('profile.access.unlink.text') }}</p>
      <UiNotice
        v-if="unlinkRefusal !== undefined"
        tone="error"
        data-part="unlink-refused"
      >
        {{ t(unlinkRefusal) }}
      </UiNotice>
    </ConfigDialog>
    <ConfigDialog
      :open="linking"
      :title="t('profile.access.link.title')"
      :submit-label="t('profile.access.link.submit')"
      :busy="linkBusy"
      :disabled="linkOptions.length === 0"
      @submit="submitLink"
      @close="linking = false"
    >
      <p>{{ t('profile.access.link.text') }}</p>
      <UiSelect
        v-if="linkOptions.length > 0"
        v-model="linkChoice"
        :label="t('profile.access.link.provider')"
        :options="linkOptions"
      />
      <p
        v-else
        data-part="link-none"
      >
        {{ t('profile.access.link.none') }}
      </p>
      <UiNotice
        v-if="linkRefusal !== undefined"
        tone="error"
        data-part="link-refused"
      >
        {{ t(linkRefusal) }}
      </UiNotice>
    </ConfigDialog>
  </ProfileCard>
</template>

<style scoped>
.identities {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A flat row (the Flat Row Rule): a line between rows, no shadow, no lift. The link and the button stand apart, so a press on one never lands on the other. */
.identity-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-5);
  min-height: var(--tap);
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--color-line);
}

.identity-row:last-child {
  border-bottom: 0;
}

.identity-row__words {
  display: flex;
  flex: 1 1 15rem;
  flex-direction: column;
  min-width: 0;
}

.identity-row__name {
  font-weight: 600;
}

.identity-row__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.identity-row__manage {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-size: var(--text-sm);
}
</style>
