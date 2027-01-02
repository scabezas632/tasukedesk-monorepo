<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ErasurePreview, PersonalDataRequest } from '@tasuke/sdk';
import { countsWords, EXTENSION_REASONS, FILE_LANGUAGES, IDENTITY_CHECKS, isForFile, ISSUE_ENDINGS, KEEP_REASONS, REJECTION_REASONS } from '../../utils/privacy-requests';
import type { FileLanguage, IssueEnding, PrivacyAction, SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0191: the questions of the page of a request: a reason from a closed list, the language of the file, or the number of the request written by hand to erase. Each says what the officer has to tell the
 * person, because Tasuke Desk sends them nothing. A refusal stays in the dialog, with what was chosen.
 */
export type Asked = { readonly what: 'identity' | 'extend' | 'reject' | 'answer' | 'confirm' | 'cancel' | 'file' | 'freeze' } | { readonly what: 'keep'; readonly ticketId: string; readonly number: string };
const props = defineProps<{ asked: Asked | undefined; request: PersonalDataRequest; preview: ErasurePreview | null | undefined; submit: SubmitPrivacy }>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useI18n();

const CHOICES: Partial<Record<Asked['what'], readonly [values: readonly string[], words: string]>> = {
  identity: [IDENTITY_CHECKS, 'privacy.identity'],
  extend: [EXTENSION_REASONS, 'privacy.extensionReasons'],
  reject: [REJECTION_REASONS, 'privacy.rejectionReasons'],
  keep: [KEEP_REASONS, 'privacy.keepReasons'],
  file: [FILE_LANGUAGES, 'privacy.file.languages'],
};
/** The last thing asked: a dialog that closes keeps its words until it is gone. */
const shown = ref<Asked>({ what: 'answer' });
const value = ref('');
/** ADR-0191 §7: what happens with the issues of Linear, asked only when there is one. */
const issues = ref<IssueEnding>('EMPTY');
/** What is known already, or the language the officer reads in. */
function firstOf({ what: asks }: Asked): string {
  if (asks === 'identity') return props.request.identityCheck ?? '';
  return asks === 'file' ? (props.request.file?.language ?? (locale.value === 'en' ? 'en' : 'es')) : '';
}
const busy = ref(false);
const error = ref<string>();
watch(
  () => props.asked,
  (asked) => {
    if (asked === undefined) return;
    shown.value = asked;
    value.value = firstOf(asked);
    issues.value = 'EMPTY';
    error.value = undefined;
  },
);
const what = computed(() => shown.value.what);
const number = computed(() => (shown.value.what === 'keep' ? shown.value.number : props.request.number));
const options = computed(() => {
  const choice = CHOICES[what.value];
  return choice?.[0].map((one) => ({ value: one, label: t(`${choice[1]}.${one}`) }));
});
/** Closing takes the file with it. */
const text = computed(() => t(what.value === 'answer' && isForFile(props.request) ? 'privacy.dialogs.answer.fileText' : `privacy.dialogs.${what.value}.text`));
const notTaken = computed(() => what.value === 'answer' && props.request.file?.state === 'READY' && props.request.file.downloads === 0);
const hasIssues = computed(() => props.preview?.external.some(({ destination, copies }) => destination === 'LINEAR' && copies > 0) === true);
const endings = computed(() => ISSUE_ENDINGS.map((ending) => ({ value: ending, label: t(`privacy.dialogs.confirm.issues.${ending}.label`), hint: t(`privacy.dialogs.confirm.issues.${ending}.hint`) })));
const typed = computed(() => value.value.trim().toUpperCase() === props.request.number);
const complete = computed(() => (what.value === 'confirm' ? typed.value : options.value === undefined || value.value !== ''));

function actionOf(asked: Asked): PrivacyAction {
  switch (asked.what) {
    case 'identity':
      return { kind: 'identity', identityCheck: value.value };
    case 'extend':
    case 'reject':
      return { kind: asked.what, reason: value.value };
    case 'keep':
      return { kind: 'keep', ticketId: asked.ticketId, reason: value.value };
    case 'confirm':
      return { kind: 'confirm', number: props.request.number, ...(hasIssues.value && { issues: issues.value }) };
    case 'file':
      return { kind: 'file', language: value.value as FileLanguage };
    default:
      return { kind: asked.what };
  }
}
async function send(): Promise<void> {
  busy.value = true;
  const outcome = await props.submit(actionOf(shown.value));
  busy.value = false;
  error.value = outcome.ok ? undefined : outcome.code;
  if (outcome.ok) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="asked !== undefined"
    :title="t(`privacy.dialogs.${what}.title`, { number })"
    :submit-label="t(`privacy.dialogs.${what}.submit`)"
    :busy="busy"
    :disabled="!complete"
    :error="error"
    @submit="send"
    @close="emit('close')"
  >
    <p>{{ text }}</p>
    <UiNotice
      v-if="notTaken"
      tone="warning"
      data-part="not-taken"
    >
      {{ t('privacy.dialogs.answer.notTaken') }}
    </UiNotice>
    <template v-if="what === 'confirm'">
      <p
        v-if="preview"
        class="cfg-strong"
      >
        {{ t('privacy.dialogs.confirm.counts', { counts: countsWords(preview.counts, t) }) }}
      </p>
      <UiOptionCards
        v-if="hasIssues"
        v-model="issues"
        stacked
        name="linear-issues"
        :legend="t('privacy.dialogs.confirm.issues.legend')"
        :options="endings"
        data-part="issue-ending"
      />
      <UiInput
        v-model="value"
        required
        :label="t('privacy.dialogs.confirm.label', { number })"
        :maxlength="20"
      />
    </template>
    <UiSelect
      v-else-if="options"
      v-model="value"
      :label="t(`privacy.dialogs.${what}.label`)"
      :placeholder="t(`privacy.dialogs.${what}.choose`)"
      :options="options"
    />
  </ConfigDialog>
</template>

<style scoped>
p {
  margin: 0;
}
</style>
