<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { IdentityProvider } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { formatDate } from '../../utils/format';
import { certificateState } from '../../utils/identity-providers';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * The client keys of a `private_key_jwt` provider (docs/09): Tasuke signs its client assertions with them and publishes their public part. The organization registers either the public
 * key set's URL (copied from here) or a key's certificate (downloaded from here, for Entra ID). Rotating publishes a new key at once, which signs after a grace; the key that signs cannot
 * be removed (the API says so). A certificate that expires within 30 days, or did, is said in words. No private key ever reaches the panel.
 */
const props = defineProps<{ open: boolean; provider: IdentityProvider | undefined; submit: SubmitAction; keySetUrl: string; keySetUrlIsPath: boolean; now: number }>();
const emit = defineEmits<{ close: [] }>();
const { t, te, locale } = useI18n();

const action = useDialogAction(props.submit);
const copied = ref(false);
const copyFailed = ref(false);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    action.reset();
    copied.value = copyFailed.value = false;
  },
);

const keys = computed(() =>
  [...(props.provider?.clientKeys ?? [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((key) => ({ ...key, certificate: certificateState(key.certificateExpiresAt, props.now) })),
);
const date = (iso: string): string => formatDate(iso, locale.value);
const certificateUrl = (kid: string): string => `/api/identity-providers/${encodeURIComponent(props.provider?.id ?? '')}/client-keys/${encodeURIComponent(kid)}/certificate`;

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.keySetUrl);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copyFailed.value = true;
    copied.value = false;
  }
}
const rotate = (): Promise<boolean> | undefined => (props.provider === undefined ? undefined : action.run({ kind: 'provider.rotateKey', providerId: props.provider.id }));
const remove = (kid: string): Promise<boolean> | undefined => (props.provider === undefined ? undefined : action.run({ kind: 'provider.removeKey', providerId: props.provider.id, kid }));
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('platform.providers.keys.title', { name: provider?.displayName ?? '' })"
    @close="emit('close')"
  >
    <p>{{ t('platform.providers.keys.intro') }}</p>
    <div class="keyset">
      <label
        class="cfg-strong"
        for="key-set-url"
      >{{ t('platform.providers.keys.keySetUrl') }}</label>
      <div class="keyset__row">
        <input
          id="key-set-url"
          class="keyset__field"
          data-part="key-set-url"
          readonly
          :value="keySetUrl"
          @focus="($event.target as HTMLInputElement).select()"
        >
        <UiButton
          variant="secondary"
          data-part="copy-key-set-url"
          @click="copy"
        >
          {{ t(copied ? 'platform.providers.keys.copied' : 'platform.providers.keys.copy') }}
        </UiButton>
      </div>
      <p
        v-if="keySetUrlIsPath"
        class="cfg-muted hint"
        data-part="key-set-url-path"
      >
        {{ t('platform.providers.keys.keySetUrlPath') }}
      </p>
      <p
        v-if="copyFailed"
        role="alert"
        class="hint"
      >
        {{ t('platform.providers.keys.copyFailed') }}
      </p>
    </div>

    <p
      v-if="keys.length === 0"
      class="cfg-muted"
      data-part="no-keys"
    >
      {{ t('platform.providers.keys.none') }}
    </p>
    <ul
      v-else
      class="keys"
      :aria-label="t('platform.providers.keys.list')"
    >
      <li
        v-for="key in keys"
        :key="key.kid"
        class="key"
        data-part="key"
        :data-kid="key.kid"
      >
        <div>
          <code class="key__kid">{{ key.kid }}</code>
          <span class="cfg-muted key__date">{{ t('platform.providers.keys.createdOn', { date: date(key.createdAt) }) }}</span>
          <span
            v-if="key.certificateExpiresAt"
            class="cfg-muted key__date"
          >{{ t('platform.providers.keys.expiresOn', { date: date(key.certificateExpiresAt) }) }}</span>
          <span
            v-if="key.certificate === 'expiring' || key.certificate === 'expired'"
            class="cfg-tag cfg-tag--archived"
            data-part="certificate-warning"
          >{{ t(`platform.providers.keys.certificate.${key.certificate}`) }}</span>
        </div>
        <div class="cfg-actions">
          <a
            v-if="key.certificateExpiresAt"
            class="download"
            data-part="download-certificate"
            :href="certificateUrl(key.kid)"
            :download="`${provider?.slug ?? 'provider'}-${key.kid}.pem`"
          >{{ t('platform.providers.keys.download') }}</a>
          <UiButton
            variant="quiet"
            data-part="remove-key"
            :aria-label="t('platform.providers.keys.removeOf', { kid: key.kid })"
            :disabled="action.busy.value"
            @click="remove(key.kid)"
          >
            {{ t('platform.providers.keys.remove') }}
          </UiButton>
        </div>
      </li>
    </ul>
    <p class="cfg-muted hint">
      {{ t('platform.providers.keys.rotationHelp') }}
    </p>
    <p
      v-if="action.error.value"
      role="alert"
      class="error"
      data-part="error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </p>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="close-keys"
        @click="emit('close')"
      >
        {{ t('common.close') }}
      </UiButton>
      <UiButton
        data-part="rotate"
        :busy="action.busy.value"
        @click="rotate"
      >
        {{ t('platform.providers.keys.rotate') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.keyset {
  display: grid;
  gap: var(--space-1);
}

.keyset__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.keyset__field {
  flex: 1 1 14rem;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  font-family: var(--font-mono, monospace);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.keys {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.key {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.key__kid {
  font-size: var(--text-sm);
  word-break: break-all;
}

.key__date,
.hint {
  display: block;
  margin: 0;
  font-size: var(--text-sm);
}

.download {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  padding: 0 var(--space-2);
  font-weight: 600;
  color: var(--color-action);
  border-radius: var(--radius-sm);
}

.download:hover {
  background: var(--color-surface-sunken);
}

.error {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
