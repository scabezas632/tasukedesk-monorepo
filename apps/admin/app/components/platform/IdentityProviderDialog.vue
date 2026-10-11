<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { IdentityProvider } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { PROVIDER_KINDS, authMethodsOf, draftOf, fieldsOf, providerRequest } from '../../utils/identity-providers';
import type { DraftField, ProviderDraft, ProviderKind } from '../../utils/identity-providers';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * Creates or edits one identity provider of the organization (ADR-0046, ADR-0047), showing only the fields of its kind. The client secret is write-only: the field starts empty, and on
 * an edit an empty field keeps the stored one. The issuer is chosen once, at creation (it never changes). Everything the shape of a field cannot say (https and a public name,
 * discovery, a public domain in JIT) is the API's, which answers with a code said in words under the form.
 */
const props = defineProps<{ open: boolean; provider?: IdentityProvider; submit: SubmitAction; callbackUrl: string }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const mode = computed(() => (props.provider === undefined ? 'create' : 'edit'));
const draft = ref<ProviderDraft>(draftOf(undefined));
const invalid = ref<DraftField>();
const action = useDialogAction(props.submit);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    draft.value = props.provider === undefined ? { ...draftOf(undefined, 'OIDC'), redirectUris: props.callbackUrl } : draftOf(props.provider);
    invalid.value = undefined;
    action.reset();
  },
  { immediate: true },
);

const set = <K extends keyof ProviderDraft>(field: K, value: ProviderDraft[K]): void => {
  draft.value = { ...draft.value, [field]: value };
};
const has = (field: ReturnType<typeof fieldsOf>[number]): boolean => fieldsOf(draft.value.kind).includes(field);
const kindOptions = computed(() => PROVIDER_KINDS.map((kind) => ({ value: kind, label: t(`platform.providers.kind.${kind}`) })));
const methodOptions = computed(() => authMethodsOf(draft.value.kind).map((method) => ({ value: method, label: t(`platform.providers.form.method.${method}`) })));
const usesSecret = computed(() => has('clientSecret') && draft.value.clientAuthMethod !== 'private_key_jwt');
const errorOf = (field: DraftField): string | undefined => (invalid.value === field ? t(`platform.providers.form.invalid.${field}`) : undefined);

function changeKind(kind: string): void {
  const next = kind as ProviderKind;
  const method = authMethodsOf(next).includes(draft.value.clientAuthMethod) ? draft.value.clientAuthMethod : 'client_secret_basic';
  draft.value = { ...draft.value, kind: next, clientAuthMethod: method, jitEnabled: fieldsOf(next).includes('jit') && draft.value.jitEnabled };
}

async function save(): Promise<void> {
  const request = providerRequest(draft.value, mode.value);
  invalid.value = request.ok ? undefined : request.field;
  if (!request.ok) return;
  const done = props.provider === undefined ? await action.run({ kind: 'provider.create', request: request.value }) : await action.run({ kind: 'provider.update', providerId: props.provider.id, request: request.value });
  if (done) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="mode === 'create' ? t('platform.providers.form.createTitle') : t('platform.providers.form.editTitle', { name: provider?.displayName ?? '' })"
    :submit-label="mode === 'create' ? t('platform.providers.form.createSubmit') : t('platform.providers.form.editSubmit')"
    :busy="action.busy.value"
    :error="action.error.value"
    @submit="save"
    @close="emit('close')"
  >
    <UiSelect
      v-if="mode === 'create'"
      data-part="kind"
      :model-value="draft.kind"
      :label="t('platform.providers.form.kind')"
      :options="kindOptions"
      @update:model-value="changeKind"
    />
    <p
      class="cfg-muted kind-help"
      data-part="kind-help"
    >
      {{ t(`platform.providers.kindHelp.${draft.kind}`) }}
    </p>
    <UiInput
      data-part="displayName"
      :model-value="draft.displayName"
      :label="t('platform.providers.form.displayName')"
      :hint="t('platform.providers.form.displayNameHint')"
      :maxlength="100"
      required
      :error="errorOf('displayName')"
      @update:model-value="(value) => set('displayName', value)"
    />
    <UiInput
      v-if="mode === 'create'"
      data-part="slug"
      :model-value="draft.slug"
      :label="t('platform.providers.form.slug')"
      :hint="t('platform.providers.form.slugHint')"
      :maxlength="32"
      required
      :error="errorOf('slug')"
      @update:model-value="(value) => set('slug', value)"
    />
    <template v-if="has('issuer')">
      <UiInput
        v-if="mode === 'create'"
        data-part="issuer"
        :model-value="draft.issuer"
        :label="t('platform.providers.form.issuer')"
        :hint="t('platform.providers.form.issuerHint')"
        :maxlength="2048"
        required
        :error="errorOf('issuer')"
        @update:model-value="(value) => set('issuer', value)"
      />
      <p
        v-else
        class="cfg-muted"
        data-part="issuer-fixed"
      >
        {{ t('platform.providers.form.issuerFixed', { issuer: draft.issuer }) }}
      </p>
    </template>
    <UiInput
      v-if="has('jwksUri')"
      data-part="jwksUri"
      :model-value="draft.jwksUri"
      :label="t('platform.providers.form.jwksUri')"
      :maxlength="2048"
      required
      :error="errorOf('jwksUri')"
      @update:model-value="(value) => set('jwksUri', value)"
    />
    <UiInput
      v-if="has('ssoUrl')"
      data-part="ssoUrl"
      :model-value="draft.ssoUrl"
      :label="t('platform.providers.form.ssoUrl')"
      :hint="t('platform.providers.form.ssoUrlHint')"
      :maxlength="2048"
      required
      :error="errorOf('ssoUrl')"
      @update:model-value="(value) => set('ssoUrl', value)"
    />
    <UiInput
      v-if="has('clientId')"
      data-part="clientId"
      :model-value="draft.clientId"
      :label="t('platform.providers.form.clientId')"
      :hint="t('platform.providers.form.clientIdHint')"
      :maxlength="255"
      required
      :error="errorOf('clientId')"
      @update:model-value="(value) => set('clientId', value)"
    />
    <UiSelect
      v-if="has('clientAuthMethod')"
      data-part="clientAuthMethod"
      :model-value="draft.clientAuthMethod"
      :label="t('platform.providers.form.clientAuthMethod')"
      :options="methodOptions"
      @update:model-value="(value) => set('clientAuthMethod', value as ProviderDraft['clientAuthMethod'])"
    />
    <UiInput
      v-if="usesSecret"
      data-part="clientSecret"
      type="password"
      autocomplete="new-password"
      :model-value="draft.clientSecret"
      :label="mode === 'create' ? t('platform.providers.form.clientSecret') : t('platform.providers.form.replaceSecret')"
      :hint="mode === 'create' ? t('platform.providers.form.clientSecretHint') : t('platform.providers.form.replaceSecretHint')"
      :maxlength="1024"
      :required="mode === 'create'"
      :error="errorOf('clientSecret')"
      @update:model-value="(value) => set('clientSecret', value)"
    />
    <p
      v-else-if="has('clientAuthMethod')"
      class="cfg-muted"
      data-part="private-key-help"
    >
      {{ t('platform.providers.form.privateKeyHelp') }}
    </p>
    <UiInput
      v-if="has('redirectUris')"
      data-part="redirectUris"
      multiline
      :rows="2"
      :model-value="draft.redirectUris"
      :label="t('platform.providers.form.redirectUris')"
      :hint="t('platform.providers.form.redirectUrisHint', { url: callbackUrl })"
      required
      :error="errorOf('redirectUris')"
      @update:model-value="(value) => set('redirectUris', value)"
    />
    <UiInput
      v-if="has('allowedDomains')"
      data-part="allowedDomains"
      multiline
      :rows="2"
      :model-value="draft.allowedDomains"
      :label="t(draft.kind === 'GOOGLE_WORKSPACE' ? 'platform.providers.form.workspaceDomains' : 'platform.providers.form.allowedDomains')"
      :hint="t(draft.kind === 'GOOGLE_WORKSPACE' ? 'platform.providers.form.workspaceDomainsHint' : 'platform.providers.form.allowedDomainsHint')"
      :required="draft.kind === 'GOOGLE_WORKSPACE'"
      :error="errorOf('allowedDomains')"
      @update:model-value="(value) => set('allowedDomains', value)"
    />
    <fieldset
      v-if="has('jit')"
      class="jit"
      data-part="jit"
    >
      <legend>{{ t('platform.providers.form.jitLegend') }}</legend>
      <UiCheckbox
        data-part="jitEnabled"
        :model-value="draft.jitEnabled"
        :label="t('platform.providers.form.jitEnabled')"
        @update:model-value="(value) => set('jitEnabled', value)"
      />
      <p class="cfg-muted">
        {{ t('platform.providers.form.jitHelp') }}
      </p>
      <UiInput
        v-if="draft.jitEnabled"
        data-part="jitDomains"
        multiline
        :rows="2"
        :model-value="draft.jitDomains"
        :label="t('platform.providers.form.jitDomains')"
        :hint="t('platform.providers.form.jitDomainsHint')"
        :error="errorOf('jitDomains')"
        @update:model-value="(value) => set('jitDomains', value)"
      />
    </fieldset>
  </ConfigDialog>
</template>

<style scoped>
.kind-help {
  margin: 0;
  font-size: var(--text-sm);
}

.jit {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.jit legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.jit p {
  margin: 0;
  font-size: var(--text-sm);
}
</style>
