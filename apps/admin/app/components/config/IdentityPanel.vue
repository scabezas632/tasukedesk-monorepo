<script setup lang="ts">
import { computed, ref } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { IDENTITY_ALGORITHMS, identityDraft } from '../../utils/product-config';
import type { IdentityField } from '../../utils/product-config';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * How the product verifies its customers (ADR-0023): the issuer of their tokens, where the public keys come from (the address of a key set, or the keys themselves, ADR-0044), the
 * algorithms and the origins whose pages may use the widget (ADR-0044). The panel shows the HOST of the key set, never the full address (its query can carry a secret), and the ids of
 * configured keys, never their material, so the form cannot be pre-filled with either: replacing them means typing or pasting them again. The origins are shown and pre-filled.
 */
interface CustomerIdentityView {
  readonly issuer: string;
  readonly keySource: 'JWKS' | 'PUBLIC_KEYS';
  readonly jwksHost: string;
  readonly publicKeyIds: readonly string[];
  readonly algorithms: readonly string[];
  readonly allowedOrigins: readonly string[];
}
/** Whose identity it is, exactly one of the two: a product's, or a product group's (ADR-0116 §1), which has the same form and its own issuer. */
const props = defineProps<{ productId?: string; groupId?: string; identity: CustomerIdentityView | null | undefined; submit: SubmitAction }>();
const { t } = useI18n();

const editing = ref(false);
const action = useDialogAction(props.submit);
const issuer = ref('');
const keySource = ref<'JWKS' | 'PUBLIC_KEYS'>('JWKS');
const jwksUri = ref('');
const publicKeys = ref('');
const allowedOrigins = ref('');
const chosen = ref<Record<string, boolean>>(Object.fromEntries(IDENTITY_ALGORITHMS.map((algorithm) => [algorithm, true])));
const invalid = ref<IdentityField>();
const keySources = computed(() => [
  { value: 'JWKS', label: t('config.identity.dialog.keySourceJwks') },
  { value: 'PUBLIC_KEYS', label: t('config.identity.dialog.keySourceKeys') },
]);

function open(): void {
  issuer.value = props.identity?.issuer ?? '';
  keySource.value = props.identity?.keySource ?? 'JWKS';
  jwksUri.value = '';
  publicKeys.value = '';
  allowedOrigins.value = (props.identity?.allowedOrigins ?? []).join('\n');
  chosen.value = Object.fromEntries(IDENTITY_ALGORITHMS.map((algorithm) => [algorithm, props.identity === null || props.identity === undefined ? true : props.identity.algorithms.includes(algorithm)]));
  invalid.value = undefined;
  action.reset();
  editing.value = true;
}

/** Closes the dialog and forgets the address of the keys that was typed: it can carry a secret, and nothing should keep it once it is sent or given up. */
function close(): void {
  editing.value = false;
  jwksUri.value = '';
  publicKeys.value = '';
}

async function save(): Promise<void> {
  const draft = identityDraft({
    issuer: issuer.value,
    keySource: keySource.value,
    jwksUri: jwksUri.value,
    publicKeys: publicKeys.value,
    allowedOrigins: allowedOrigins.value,
    algorithms: IDENTITY_ALGORITHMS.filter((algorithm) => chosen.value[algorithm] === true),
  });
  if (!draft.ok) return void (invalid.value = draft.field);
  invalid.value = undefined;
  const sent =
    props.groupId !== undefined
      ? ({ kind: 'productGroup.identity', groupId: props.groupId, ...draft.value } as const)
      : props.productId !== undefined
        ? ({ kind: 'identity.configure', productId: props.productId, ...draft.value } as const)
        : undefined;
  if (sent !== undefined && (await action.run(sent))) close();
}
</script>

<template>
  <div class="panel">
    <UiState
      v-if="identity === null || identity === undefined"
      class="panel__empty"
      kind="empty"
      :title="groupId === undefined ? t('config.identity.empty.title') : t('platform.productGroups.identity.empty.title')"
      :description="groupId === undefined ? t('config.identity.empty.text') : t('platform.productGroups.identity.empty.text')"
    >
      <template #actions>
        <UiButton
          data-part="configure"
          @click="open"
        >
          {{ t('config.identity.configure') }}
        </UiButton>
      </template>
    </UiState>
    <template v-else>
      <dl class="facts">
        <div>
          <dt>{{ t('config.identity.issuer') }}</dt>
          <dd data-part="issuer">
            {{ identity.issuer }}
          </dd>
        </div>
        <div>
          <dt>{{ t('config.identity.keySource') }}</dt>
          <dd data-part="key-source">
            {{ identity.keySource === 'PUBLIC_KEYS' ? t('config.identity.keySourceKeys') : t('config.identity.keySourceJwks') }}
          </dd>
        </div>
        <div v-if="identity.keySource === 'PUBLIC_KEYS'">
          <dt>{{ t('config.identity.publicKeyIds') }}</dt>
          <dd data-part="public-key-ids">
            {{ identity.publicKeyIds.join(', ') }}
          </dd>
        </div>
        <div v-else>
          <dt>{{ t('config.identity.jwksHost') }}</dt>
          <dd data-part="jwks-host">
            {{ identity.jwksHost }}
          </dd>
        </div>
        <div>
          <dt>{{ t('config.identity.algorithms') }}</dt>
          <dd data-part="algorithms">
            {{ identity.algorithms.length === 0 ? t('config.identity.algorithmsDefault') : identity.algorithms.join(', ') }}
          </dd>
        </div>
        <div>
          <dt>{{ t('config.identity.allowedOrigins') }}</dt>
          <dd data-part="allowed-origins">
            <ul
              v-if="identity.allowedOrigins.length > 0"
              class="origins"
            >
              <li
                v-for="origin in identity.allowedOrigins"
                :key="origin"
              >
                {{ origin }}
              </li>
            </ul>
            <template v-else>
              {{ t('config.identity.allowedOriginsNone') }}
            </template>
          </dd>
        </div>
      </dl>
      <div>
        <UiButton
          variant="secondary"
          data-part="configure"
          @click="open"
        >
          {{ t('config.identity.edit') }}
        </UiButton>
      </div>
    </template>

    <ConfigDialog
      :open="editing"
      :title="t('config.identity.dialog.title')"
      :submit-label="t('config.identity.dialog.submit')"
      :busy="action.busy.value"
      :error="action.error.value"
      @submit="save"
      @close="close"
    >
      <UiInput
        v-model="issuer"
        data-part="issuer-input"
        :label="t('config.identity.dialog.issuer')"
        :maxlength="255"
        required
        :error="invalid === 'issuer' ? t('config.identity.dialog.issuerInvalid') : undefined"
      />
      <UiSelect
        v-model="keySource"
        data-part="key-source-input"
        :label="t('config.identity.dialog.keySource')"
        :options="keySources"
      />
      <UiInput
        v-if="keySource === 'JWKS'"
        v-model="jwksUri"
        data-part="jwks-uri-input"
        type="url"
        :label="t('config.identity.dialog.jwksUri')"
        :hint="t('config.identity.dialog.jwksHint')"
        :maxlength="2048"
        required
        :error="invalid === 'jwksUri' ? t('config.identity.dialog.jwksInvalid') : undefined"
      />
      <UiInput
        v-else
        v-model="publicKeys"
        data-part="public-keys-input"
        multiline
        :rows="6"
        :label="t('config.identity.dialog.publicKeys')"
        :hint="t('config.identity.dialog.publicKeysHint')"
        required
        :error="invalid === 'publicKeys' ? t('config.identity.dialog.publicKeysInvalid') : undefined"
      />
      <UiInput
        v-model="allowedOrigins"
        data-part="allowed-origins-input"
        multiline
        :rows="3"
        :label="t('config.identity.dialog.allowedOrigins')"
        :hint="t('config.identity.dialog.allowedOriginsHint')"
        :error="invalid === 'allowedOrigins' ? t('config.identity.dialog.allowedOriginsInvalid') : undefined"
      />
      <fieldset class="algorithms">
        <legend>{{ t('config.identity.dialog.algorithmsLegend') }}</legend>
        <UiCheckbox
          v-for="algorithm in IDENTITY_ALGORITHMS"
          :key="algorithm"
          :model-value="chosen[algorithm] === true"
          @update:model-value="(checked: boolean) => (chosen[algorithm] = checked)"
          :label="algorithm"
          :value="algorithm"
        />
        <p class="algorithms__hint">
          {{ t('config.identity.dialog.algorithmsHint') }}
        </p>
        <p
          v-if="invalid === 'algorithms' && IDENTITY_ALGORITHMS.every((algorithm) => chosen[algorithm] !== true)"
          class="algorithms__error"
          role="alert"
          data-part="algorithms-error"
        >
          {{ t('config.identity.dialog.algorithmsInvalid') }}
        </p>
      </fieldset>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-4);
  justify-items: start;
}

/* The surfaces reach the edge of the page; the controls under them stay at the start. */
.panel__empty,
.facts {
  justify-self: stretch;
}

.facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.facts dt {
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.facts dd {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.origins {
  margin: 0;
  padding: 0;
  list-style: none;
}

.algorithms {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  border: 0;
}

.algorithms legend {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.algorithms__error {
  margin: 0;
  font-weight: 600;
}

.algorithms__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
