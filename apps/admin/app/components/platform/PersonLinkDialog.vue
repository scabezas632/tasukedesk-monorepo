<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanSubject } from '../../utils/platform-admin';
import type { AgentRow } from '../../utils/platform-admin';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** Linking the identity a person signs in with; it says which accounts they have already, since the list does not. */
const props = defineProps<{ row: AgentRow | undefined; providers: ReadonlyArray<{ readonly name: string; readonly label: string }>; status: 'ready' | 'loading' | 'error'; error?: string; submit: SubmitAction }>();
const emit = defineEmits<{ close: []; retry: [] }>();
const { t, te, locale } = useI18n();

const action = useDialogAction(props.submit);
const provider = ref('');
const subject = ref('');
const providerError = ref<string>();
const subjectError = ref<string>();
const options = computed(() => props.providers.map((entry) => ({ value: entry.name, label: entry.label })));
const accounts = computed(() => {
  const labels = (props.row?.providers ?? []).map((name) => props.providers.find((entry) => entry.name === name)?.label ?? name);
  return new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(labels);
});
watch(
  () => props.row,
  (row) => {
    if (row === undefined) return;
    provider.value = '';
    subject.value = '';
    providerError.value = undefined;
    subjectError.value = undefined;
    action.reset();
  },
);
async function link(): Promise<void> {
  const row = props.row;
  if (row === undefined) return;
  providerError.value = provider.value === '' ? t('platform.agents.providerRequired') : undefined;
  const cleaned = cleanSubject(subject.value);
  subjectError.value = cleaned.ok ? undefined : t(cleaned.reason === 'EMPTY' ? 'platform.agents.subjectEmpty' : 'platform.agents.subjectTooLong');
  if (providerError.value !== undefined || !cleaned.ok) return;
  if (await action.run({ kind: 'agent.linkIdentity', agentId: row.id, provider: provider.value, subject: cleaned.value })) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="t('platform.agents.linkTitle', { name: row?.name ?? '' })"
    :submit-label="t('platform.agents.linkSubmit')"
    :busy="action.busy.value"
    :error="action.error.value"
    :disabled="status !== 'ready' || options.length === 0"
    @submit="link"
    @close="emit('close')"
  >
    <p
      v-if="row"
      class="cfg-muted"
      data-part="linked-accounts"
    >
      {{ row.providers.length === 0 ? t('platform.agents.noLinkedAccounts') : t('platform.agents.linkedAccounts', { accounts }) }}
    </p>
    <p
      v-if="status === 'loading'"
      class="cfg-muted"
      data-part="providers-loading"
    >
      {{ t('platform.agents.providersLoading') }}
    </p>
    <div
      v-else-if="status === 'error'"
      class="providers-error"
      role="alert"
      data-part="providers-error"
    >
      <p>{{ t(problemMessageKey(error ?? 'UNKNOWN', (key) => te(key))) }}</p>
      <UiButton
        variant="secondary"
        data-part="retry-providers"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
    <p
      v-else-if="options.length === 0"
      class="cfg-muted"
      data-part="no-providers"
    >
      {{ t('platform.agents.noProviders') }}
    </p>
    <template v-else>
      <UiSelect
        v-model="provider"
        data-part="provider"
        :label="t('platform.agents.providerLabel')"
        :placeholder="t('platform.agents.providerChoose')"
        :options="options"
        :error="providerError"
      />
      <UiInput
        v-model="subject"
        data-part="subject"
        :label="t('platform.agents.subjectLabel')"
        :hint="t('platform.agents.subjectHint')"
        :maxlength="255"
        required
        :error="subjectError"
      />
    </template>
  </ConfigDialog>
</template>

<style scoped>
.providers-error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  font-weight: 600;
}
</style>
