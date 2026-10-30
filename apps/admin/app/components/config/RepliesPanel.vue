<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { JSONContent } from '@tiptap/core';
import type { ReplySettings, SignatureAttachment } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import {
  isShownSignatureFile,
  MAX_SIGNATURE_CHARACTERS,
  MAX_SIGNATURE_FILES,
  previewSignature,
  SIGNATURE_FIELDS,
  signatureFileRefusalOf,
  signatureFileUrl,
  signatureTooLong,
  unknownSignatureFields,
} from '../../utils/reply-settings';
import type { SignatureField, SignatureFileActions } from '../../utils/reply-settings';
import { bodyReasonKey, contentOfMarkdown } from '../../utils/rich-text';
import type { HeadingLevel, RichTextState, UploadedFile } from '../../utils/rich-text';
import RichTextEditor from '../editor/RichTextEditor.vue';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigCard from './ConfigCard.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * How the replies of the product leave (ADR-0008, ADR-0048 §8, decisions P4 and P6): the undo window, the sender name (each option says what it costs), one signature,
 * the quote the reply carries (ADR-0073 §3) and the language of the customer's system texts. The API decides.
 *
 * The signature (ADR-0087 §5) is written in the visual editor, without level-1 headings, and saved as markdown of the subset. Its smart fields are inserted as tokens
 * at the caret and previewed with sample values as literal text; its images (a logo) are files of the signature, uploaded and shown through the BFF; a field the API
 * does not know is named before saving, and a refusal of the API says why in words.
 */
const props = withDefaults(
  defineProps<{ productId: string; productName: string; settings: ReplySettings; submit: SubmitAction; files?: readonly SignatureAttachment[]; fileActions?: SignatureFileActions }>(),
  { files: () => [], fileActions: undefined },
);
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
const ids = { sender: useId(), quote: useId(), signature: useId() };

/** The signature has no level-1 heading (ADR-0087 §4): a reply's own text is the body of the e-mail. */
const SIGNATURE_HEADINGS: readonly HeadingLevel[] = [2, 3];
/** vue-i18n reads a dot as a level: the labels of the fields are kept under keys without one. */
const FIELD_KEY: Readonly<Record<SignatureField, string>> = { 'agent.displayName': 'agentDisplayName', 'product.name': 'productName', 'team.name': 'teamName', 'ticket.number': 'ticketNumber' };

const undoWindow = ref('');
const senderName = ref<ReplySettings['senderName']>('AGENT_AND_PRODUCT');
const customerLanguage = ref<ReplySettings['customerLanguage']>('es');
const quoteMode = ref<ReplySettings['quoteMode']>('NONE');
const load = (settings: ReplySettings): void => {
  undoWindow.value = String(settings.undoWindowSeconds);
  senderName.value = settings.senderName;
  customerLanguage.value = settings.customerLanguage;
  // ADR-0073 §3: settings saved before the quote existed read as «Sin cita», as the API reads them.
  quoteMode.value = settings.quoteMode ?? 'NONE';
};
watch(() => props.settings, load, { immediate: true });

/** The saved signature opens in the editor once; after a save the editor already holds what the API kept. */
const initialSignature: JSONContent = contentOfMarkdown(props.settings.signature ?? '', { headingLevels: SIGNATURE_HEADINGS });
const signatureText = ref<RichTextState>({ markdown: props.settings.signature ?? '', length: (props.settings.signature ?? '').length, over: false, blank: (props.settings.signature ?? '') === '' });
const signature = computed(() => signatureText.value.markdown);
const field = useTemplateRef<{ insert: (content: JSONContent) => void; removeAttachment: (attachmentId: string) => void }>('field');

const windowSeconds = computed(() => (/^\d{1,2}$/.test(undoWindow.value.trim()) ? Number(undoWindow.value.trim()) : Number.NaN));
const windowError = computed(() => (Number.isInteger(windowSeconds.value) && windowSeconds.value <= 60 ? undefined : t('config.replies.windowInvalid')));
const unknown = computed(() => unknownSignatureFields(signature.value));
const tooLong = computed(() => signatureTooLong(signature.value));
const signatureError = computed(() =>
  unknown.value.length > 0 ? t('config.replies.signatureUnknown', { fields: unknown.value.join(', ') }) : tooLong.value ? t('config.replies.signatureTooLong', { max: MAX_SIGNATURE_CHARACTERS }) : undefined,
);
const sample = computed(() => ({ 'agent.displayName': t('config.replies.sample.agent'), 'product.name': props.productName, 'team.name': t('config.replies.sample.team'), 'ticket.number': t('config.replies.sample.ticket') }));
const preview = computed(() => previewSignature(signature.value.trim(), sample.value));

/** A smart field goes in as its token where the caret is; the API fills it as literal text when a reply is written. */
const insertField = (name: SignatureField): void => field.value?.insert({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `{{${name}}}` }] }] });

// The signature's own files: shown inline through the BFF once the scanner let them through; uploaded from the editor, removed from the list.
const shown = computed(() => new Set(props.files.filter(isShownSignatureFile).map((file) => file.id)));
const imageSource = (attachmentId: string): string | undefined => (shown.value.has(attachmentId) ? signatureFileUrl(props.productId, attachmentId, true) : undefined);
const known = (attachmentId: string): boolean => props.files.some((file) => file.id === attachmentId);
const fileError = ref<string>();
const fileBusy = ref(false);
const fileRefusalText = (code: string, reason?: string): string => {
  const reasonKey = bodyReasonKey(reason, 'config.replies.reasons', (key) => te(key));
  if (reasonKey !== undefined) return t(reasonKey);
  return te(`config.replies.files.errors.${code}`) ? t(`config.replies.files.errors.${code}`, { max: MAX_SIGNATURE_FILES }) : t(problemMessageKey(code, (key) => te(key)));
};
async function upload(file: File): Promise<UploadedFile | undefined> {
  fileError.value = undefined;
  const actions = props.fileActions;
  if (actions === undefined) return undefined;
  const refused = signatureFileRefusalOf(file, props.files);
  if (refused !== undefined) {
    fileError.value = fileRefusalText(refused);
    return undefined;
  }
  fileBusy.value = true;
  try {
    const outcome = await actions.upload(file);
    if (!outcome.ok) {
      fileError.value = fileRefusalText(outcome.code, outcome.reason);
      return undefined;
    }
    return { id: outcome.file.id, name: outcome.file.fileName, contentType: file.type };
  } finally {
    fileBusy.value = false;
  }
}
async function removeFile(file: SignatureAttachment): Promise<void> {
  const actions = props.fileActions;
  if (actions === undefined || fileBusy.value) return;
  fileError.value = undefined;
  fileBusy.value = true;
  try {
    const outcome = await actions.remove(file.id);
    if (!outcome.ok) fileError.value = fileRefusalText(outcome.code, outcome.reason);
  } finally {
    fileBusy.value = false;
  }
}

/** A refusal of the save: the reason of a refused signature in words when the API named one, else its code. */
const saveError = computed(() => {
  const code = action.error.value;
  if (code === undefined) return undefined;
  const reasonKey = bodyReasonKey(action.reason.value, 'config.replies.reasons', (key) => te(key));
  return t(reasonKey ?? problemMessageKey(code, (key) => te(key)));
});
const senderPreview = computed(() => (senderName.value === 'PRODUCT_ONLY' ? sample.value['team.name'] : `${sample.value['agent.displayName']} · ${props.productName}`));
const languages = computed(() => [
  { value: 'es', label: t('config.replies.language.es') },
  { value: 'en', label: t('config.replies.language.en') },
]);
const options = ['AGENT_AND_PRODUCT', 'PRODUCT_ONLY'] as const;
const quoteOptions = ['NONE', 'LAST_CUSTOMER_MESSAGE'] as const;

async function save(): Promise<void> {
  if (windowError.value !== undefined || signatureError.value !== undefined) return;
  const text = signature.value.trim();
  await action.run({
    kind: 'replies.configure',
    productId: props.productId,
    settings: { undoWindowSeconds: windowSeconds.value, senderName: senderName.value, signature: text === '' ? null : text, customerLanguage: customerLanguage.value, quoteMode: quoteMode.value },
  });
}
</script>

<template>
  <ConfigCard
    :title="t('config.replies.card.title')"
    :purpose="t('config.replies.card.purpose')"
    state="configured"
  >
  <form
    class="replies"
    data-part="replies-form"
    @submit.prevent="save"
  >
    <UiInput
      v-model="undoWindow"
      :label="t('config.replies.window')"
      :hint="t('config.replies.windowHint')"
      :error="windowError"
      type="number"
      data-part="undo-window"
    />

    <fieldset class="replies__group">
      <legend class="replies__legend">
        {{ t('config.replies.sender') }}
      </legend>
      <label
        v-for="option in options"
        :key="option"
        class="replies__option"
        :data-part="`sender-${option}`"
      >
        <input
          v-model="senderName"
          type="radio"
          :name="ids.sender"
          :value="option"
        >
        <span class="replies__option-text">
          <strong>{{ t(`config.replies.senderOption.${option}.label`) }}</strong>
          <span class="replies__tradeoff">{{ t(`config.replies.senderOption.${option}.tradeoff`) }}</span>
        </span>
      </label>
      <p
        class="replies__note"
        data-part="sender-preview"
      >
        {{ t('config.replies.senderPreview', { name: senderPreview }) }}
      </p>
    </fieldset>

    <div
      class="replies__signature"
      data-part="signature"
    >
      <span
        :id="`${ids.signature}-label`"
        class="replies__legend"
      >{{ t('config.replies.signature') }}</span>
      <p
        :id="`${ids.signature}-hint`"
        class="replies__note"
      >
        {{ t('config.replies.signatureHint', { max: MAX_SIGNATURE_FILES }) }}
      </p>
      <div
        class="replies__fields"
        role="group"
        :aria-label="t('config.replies.insertField')"
      >
        <span class="replies__note">{{ t('config.replies.insertField') }}</span>
        <UiButton
          v-for="name in SIGNATURE_FIELDS"
          :key="name"
          type="button"
          variant="secondary"
          :data-part="`signature-field-${name}`"
          @click="insertField(name)"
        >
          {{ t(`config.replies.field.${FIELD_KEY[name]}`) }}
        </UiButton>
      </div>
      <RichTextEditor
        ref="field"
        :labelledby="`${ids.signature}-label`"
        :describedby="`${ids.signature}-hint`"
        :heading-levels="SIGNATURE_HEADINGS"
        :max="MAX_SIGNATURE_CHARACTERS"
        :content="initialSignature"
        :image-source="imageSource"
        :upload="fileActions ? upload : undefined"
        :known-attachment="known"
        :invalid="signatureError !== undefined"
        @change="signatureText = $event"
      />
      <p
        v-if="signatureError"
        class="replies__error"
        role="alert"
        data-part="signature-error"
      >
        {{ signatureError }}
      </p>
    </div>
    <section
      v-if="fileActions"
      class="replies__files"
      :aria-labelledby="`${ids.signature}-files`"
      data-part="signature-files"
    >
      <h3
        :id="`${ids.signature}-files`"
        class="replies__legend"
      >
        {{ t('config.replies.files.title') }}
      </h3>
      <p class="replies__note">
        {{ t('config.replies.files.hint', { max: MAX_SIGNATURE_FILES }) }}
      </p>
      <ul
        v-if="files.length > 0"
        class="replies__file-list"
      >
        <li
          v-for="file in files"
          :key="file.id"
          class="replies__file"
          data-part="signature-file"
        >
          <span class="replies__file-name">{{ file.fileName }}</span>
          <span
            class="cfg-tag"
            :data-scan="file.scanStatus"
          >{{ t(`config.quickReplies.files.scan.${file.scanStatus}`) }}</span>
          <UiButton
            variant="quiet"
            :busy="fileBusy"
            :aria-label="t('config.replies.files.removeOf', { name: file.fileName })"
            data-part="signature-file-remove"
            @click="removeFile(file)"
          >
            {{ t('config.replies.files.remove') }}
          </UiButton>
        </li>
      </ul>
      <p
        v-else
        class="replies__note"
      >
        {{ t('config.replies.files.none') }}
      </p>
      <p
        v-if="fileError"
        class="replies__error"
        role="alert"
        data-part="signature-files-error"
      >
        {{ fileError }}
      </p>
    </section>
    <figure
      class="replies__preview"
      data-part="signature-preview"
    >
      <figcaption>{{ t('config.replies.preview') }}</figcaption>
      <MessageMarkdown
        v-if="preview !== ''"
        :body="preview"
        :image-source="imageSource"
        compact
      />
      <p v-else>
        {{ t('config.replies.noSignature') }}
      </p>
    </figure>

    <fieldset
      class="replies__group"
      data-part="quote-mode"
    >
      <legend class="replies__legend">
        {{ t('config.replies.quote') }}
      </legend>
      <p class="replies__note">
        {{ t('config.replies.quoteHint') }}
      </p>
      <label
        v-for="option in quoteOptions"
        :key="option"
        class="replies__option"
        :data-part="`quote-${option}`"
      >
        <input
          v-model="quoteMode"
          type="radio"
          :name="ids.quote"
          :value="option"
        >
        <span class="replies__option-text">
          <strong>{{ t(`config.replies.quoteOption.${option}.label`) }}</strong>
          <span class="replies__tradeoff">{{ t(`config.replies.quoteOption.${option}.explanation`) }}</span>
        </span>
      </label>
    </fieldset>

    <UiSelect
      v-model="customerLanguage"
      :label="t('config.replies.languageLabel')"
      :options="languages"
      data-part="customer-language"
    />

    <div class="replies__actions cfg-card__foot">
      <p
        v-if="saveError"
        class="replies__error"
        role="alert"
        data-part="error"
      >
        {{ saveError }}
      </p>
      <UiButton
        type="submit"
        data-part="save"
        :busy="action.busy.value"
        :disabled="windowError !== undefined || signatureError !== undefined"
      >
        {{ t('config.replies.save') }}
      </UiButton>
    </div>
  </form>
  </ConfigCard>
</template>

<style scoped>
.replies {
  display: grid;
  gap: var(--space-4);
}

.replies__group {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.replies__legend {
  margin-block-end: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 700;
}

.replies__option {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.replies__option-text {
  display: grid;
  gap: var(--space-1);
}

.replies__tradeoff,
.replies__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.replies__actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

/* An error said in words on the error ground with its edge, never a colour alone. */
.replies__error {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.replies__preview {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
}

.replies__signature,
.replies__files {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.replies__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.replies__file-list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.replies__file {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.replies__file-name {
  overflow-wrap: anywhere;
}

.replies__preview figcaption {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}
</style>
