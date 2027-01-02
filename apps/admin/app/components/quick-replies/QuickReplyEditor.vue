<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef } from 'vue';
import type { JSONContent } from '@tiptap/core';
import type { CannedResponse, CustomField, Topic } from '@tasuke/sdk';
import type { QuickReplyActions } from '../../composables/useQuickReplies';
import { problemMessageKey } from '../../utils/problem';
import {
  emptyQuickReplyForm,
  isPreviewableFile,
  MAX_QUICK_REPLY_SHORTCUT,
  MAX_QUICK_REPLY_TEXT,
  previewQuickReply,
  QUICK_REPLY_FIELDS,
  quickReplyCustomFieldHelp,
  quickReplyFileUrl,
  quickReplyForm,
  quickReplyValues,
} from '../../utils/quick-replies';
import type { FieldError, QuickReplyErrors, QuickReplyField, QuickReplyForm, QuickReplyFormField, QuickReplyRefusal } from '../../utils/quick-replies';
import { bodyReasonKey, contentOfMarkdown } from '../../utils/rich-text';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import { topicRows } from '../../utils/topic-tree';
import RichTextEditor from '../editor/RichTextEditor.vue';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import QuickReplyFiles from './QuickReplyFiles.vue';

/**
 * The form of a quick reply (ADR-0080 §3-§7): its title, an optional shortcut, its usage (forced to internal notes for a specialist team), the topics of the product it
 * belongs to, and its text with the fields it may use, inserted from a picker and previewed with sample values as the agent will see them when inserting it. The files go
 * to a saved reply. The form checks only the shape; the API judges the rest and its refusal is said on the field it names.
 *
 * The text is written in the visual editor and saved as markdown of the subset (ADR-0087 §6); a field goes in as its token at the caret, and the preview fills it
 * with a sample value as literal text. The images and files of the text are the reply's own: uploaded from the editor once the reply is saved, shown through the BFF.
 */
const props = defineProps<{
  reply?: CannedResponse | undefined;
  forcedInternal: boolean;
  topics: readonly Topic[];
  productName: string;
  agentName: string;
  actions: QuickReplyActions;
  /** ADR-0118 §13: the product's custom fields, for the help of `{{ticket.fields.<key>}}`; none while (or if) the catalog cannot be read. */
  customFields?: readonly CustomField[] | undefined;
}>();
const emit = defineEmits<{ created: [id: string]; done: []; cancel: [] }>();
const { t, te } = useI18n();
const id = useId();

const form = ref<QuickReplyForm>(props.reply === undefined ? emptyQuickReplyForm() : quickReplyForm(props.reply));
/**
 * A specialist team's reply is offered for notes only (ADR-0080 §3): the select shows it and cannot change. A new one is saved INTERNAL_ONLY; one already saved keeps its
 * usage, since the API derives the effective one from the team's level, which can change.
 */
const usage = computed({
  get: () => (props.forcedInternal ? 'INTERNAL_ONLY' : form.value.usage),
  set: (value: string) => void (form.value.usage = value === 'INTERNAL_ONLY' ? 'INTERNAL_ONLY' : 'ANY'),
});
const localErrors = ref<QuickReplyErrors>({});
const refusal = ref<QuickReplyRefusal>();
const busy = ref(false);
const heading = ref<HTMLElement>();
const editor = useTemplateRef<{ insert: (content: JSONContent) => void }>('editor');
/** The saved text opens in the editor once; what the agent writes comes back as markdown on every change. */
const initialText: JSONContent = contentOfMarkdown(form.value.text);
const textState = ref<RichTextState>();
const onText = (state: RichTextState): void => {
  textState.value = state;
  form.value.text = state.markdown;
};

/** The reply's own files: an image shows inline through the BFF once the scanner let it through; a file is its download chip. */
const fileOf = (attachmentId: string) => props.reply?.attachments.find((file) => file.id === attachmentId);
const imageSource = (attachmentId: string): string | undefined => {
  const file = fileOf(attachmentId);
  return props.reply !== undefined && file !== undefined && isPreviewableFile(file) ? quickReplyFileUrl(props.reply.id, attachmentId, true) : undefined;
};
const fileHref = (attachmentId: string): string | undefined => {
  const file = fileOf(attachmentId);
  return props.reply !== undefined && file !== undefined && file.scanStatus !== 'PENDING' && file.scanStatus !== 'INFECTED' ? quickReplyFileUrl(props.reply.id, attachmentId) : undefined;
};
const fileUnscannable = (attachmentId: string): boolean => fileOf(attachmentId)?.scanStatus === 'UNSCANNABLE';
const known = (attachmentId: string): boolean => fileOf(attachmentId) !== undefined;
const uploadError = ref<string>();
/** A file put in the text goes to the saved reply first; a refusal is said under the text. */
async function upload(file: File): Promise<UploadedFile | undefined> {
  const reply = props.reply;
  if (reply === undefined) return undefined;
  uploadError.value = undefined;
  const outcome = await props.actions.upload(reply.id, file);
  if (!outcome.ok) {
    uploadError.value = t(problemMessageKey(outcome.code, (key) => te(key)));
    return undefined;
  }
  return { id: outcome.attachment.id, name: outcome.attachment.fileName, contentType: file.type };
}
onMounted(() => void nextTick(() => heading.value?.focus()));

/** vue-i18n reads a dot as a level: the labels of the fields are kept under keys without one. */
const FIELD_KEY: Readonly<Record<QuickReplyField, string>> = { 'contact.firstName': 'contactFirstName', 'ticket.number': 'ticketNumber', 'product.name': 'productName', 'agent.displayName': 'agentDisplayName' };

/** ADR-0118 §13: the custom fields the text may name, and which ones a reply to the customer fills. */
const customFieldHelp = computed(() => quickReplyCustomFieldHelp(props.customFields ?? []));

/** How a field is written in the text. */
const token = (field: QuickReplyField): string => `{{${field}}}`;

const usageOptions = computed(() => [
  { value: 'ANY', label: t('config.quickReplies.usage.ANY') },
  { value: 'INTERNAL_ONLY', label: t('config.quickReplies.usage.INTERNAL_ONLY') },
]);
/** The active topics of the product, in the order of their tree, each with its path; one the reply has and that was archived since stays checked and shown. */
const topicOptions = computed(() =>
  topicRows([...props.topics])
    .filter((row) => !row.topic.archived || form.value.topicIds.includes(row.topic.id))
    .map((row) => ({ id: row.topic.id, label: row.path.join(t('common.pathSeparator')) })),
);
const toggleTopic = (topicId: string, on: boolean): void => {
  const others = form.value.topicIds.filter((value) => value !== topicId);
  form.value.topicIds = on ? [...others, topicId] : others;
};

const say = (error: FieldError | undefined): string | undefined => (error === undefined ? undefined : t(error.key, error.params ?? {}));
/** What is said on a field: the form's own check first, else the API's refusal when it names that field. */
function fieldError(name: QuickReplyFormField): string | undefined {
  const local = say(localErrors.value[name]);
  if (local !== undefined) return local;
  const refused = refusal.value;
  if (refused?.field !== name) return undefined;
  const reasonKey = refused.code === 'INVALID_CANNED_RESPONSE' ? bodyReasonKey(refused.reason, 'config.quickReplies.reasons', (key) => te(key)) : undefined;
  return t(reasonKey ?? problemMessageKey(refused.code, (key) => te(key)));
}
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('config.quickReplies.fixErrors');
  return refusal.value === undefined || refusal.value.field !== undefined ? undefined : t(problemMessageKey(refusal.value.code, (key) => te(key)));
});

const preview = computed(() =>
  previewQuickReply(form.value.text.trim(), {
    'contact.firstName': t('config.quickReplies.sample.firstName'),
    'ticket.number': t('config.replies.sample.ticket'),
    'product.name': props.productName,
    'agent.displayName': props.agentName,
  }),
);

/** A field goes in as its token where the caret is. */
const insert = (field: QuickReplyField): void => editor.value?.insert({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: token(field) }] }] });

async function submit(): Promise<void> {
  if (busy.value || textState.value?.over === true) return;
  refusal.value = undefined;
  const result = quickReplyValues(form.value, { hasFiles: (props.reply?.attachments.length ?? 0) > 0, forcedInternal: props.forcedInternal && props.reply === undefined });
  if (!result.ok) {
    localErrors.value = result.errors;
    return;
  }
  localErrors.value = {};
  busy.value = true;
  try {
    const outcome = await props.actions.save(props.reply?.id, result.values);
    if (!outcome.ok) refusal.value = outcome;
    else if (props.reply === undefined && outcome.id !== undefined) emit('created', outcome.id);
    else emit('done');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="qr-editor">
    <form
      class="qr-editor__form"
      data-part="quick-reply-form"
      :aria-labelledby="`${id}-title`"
      novalidate
      @submit.prevent="submit"
    >
      <h2
        :id="`${id}-title`"
        ref="heading"
        class="qr-editor__title"
        tabindex="-1"
      >
        {{ reply === undefined ? t('config.quickReplies.newTitle') : t('config.quickReplies.editTitle', { title: reply.title }) }}
      </h2>

      <UiInput
        v-model="form.title"
        :label="t('config.quickReplies.title')"
        :error="fieldError('title')"
        data-part="quick-reply-title"
      />
      <UiInput
        v-model="form.shortcut"
        :label="t('config.quickReplies.shortcut')"
        :hint="t('config.quickReplies.shortcutHint', { max: MAX_QUICK_REPLY_SHORTCUT })"
        :error="fieldError('shortcut')"
        data-part="quick-reply-shortcut"
      />
      <div class="qr-editor__usage">
        <UiSelect
          v-model="usage"
          :label="t('config.quickReplies.usageLabel')"
          :options="usageOptions"
          :disabled="forcedInternal"
          data-part="quick-reply-usage"
        />
        <p class="qr-editor__note">
          {{ forcedInternal ? t('config.quickReplies.usageForced') : t('config.quickReplies.usageHint') }}
        </p>
        <p
          v-if="fieldError('usage')"
          class="qr-editor__field-error"
          role="alert"
        >
          {{ fieldError('usage') }}
        </p>
      </div>

      <fieldset
        class="qr-editor__topics"
        data-part="quick-reply-topics"
      >
        <legend>{{ t('config.quickReplies.topics') }}</legend>
        <p class="qr-editor__note">
          {{ t('config.quickReplies.topicsHint') }}
        </p>
        <p
          v-if="topicOptions.length === 0"
          class="qr-editor__note"
        >
          {{ t('config.quickReplies.noTopics') }}
        </p>
        <div
          v-else
          class="qr-editor__topic-list"
        >
          <UiCheckbox
            v-for="topic in topicOptions"
            :key="topic.id"
            :label="topic.label"
            :model-value="form.topicIds.includes(topic.id)"
            @update:model-value="toggleTopic(topic.id, $event)"
          />
        </div>
        <p
          v-if="fieldError('topicIds')"
          class="qr-editor__field-error"
          role="alert"
        >
          {{ fieldError('topicIds') }}
        </p>
      </fieldset>

      <div
        class="qr-editor__fields"
        role="group"
        :aria-label="t('config.quickReplies.insertField')"
      >
        <span class="qr-editor__note">{{ t('config.quickReplies.insertField') }}</span>
        <UiButton
          v-for="field in QUICK_REPLY_FIELDS"
          :key="field"
          type="button"
          variant="secondary"
          :data-part="`quick-reply-field-${field}`"
          @click="insert(field)"
        >
          {{ t(`config.quickReplies.field.${FIELD_KEY[field]}`) }}
        </UiButton>
      </div>
      <div
        class="qr-editor__text"
        data-part="quick-reply-text"
      >
        <span
          :id="`${id}-text`"
          class="qr-editor__label"
        >{{ t('config.quickReplies.text') }}</span>
        <p
          :id="`${id}-text-hint`"
          class="qr-editor__note"
        >
          {{ t('config.quickReplies.textHint', { max: MAX_QUICK_REPLY_TEXT }) }}
        </p>
        <RichTextEditor
          ref="editor"
          :labelledby="`${id}-text`"
          :describedby="`${id}-text-hint`"
          :max="MAX_QUICK_REPLY_TEXT"
          :content="initialText"
          :image-source="imageSource"
          :upload="reply === undefined ? undefined : upload"
          :known-attachment="known"
          :invalid="fieldError('text') !== undefined"
          @change="onText"
        />
        <p
          v-if="fieldError('text') || uploadError"
          class="qr-editor__field-error"
          role="alert"
        >
          {{ fieldError('text') ?? uploadError }}
        </p>
      </div>
      <details
        class="qr-editor__help"
        data-part="quick-reply-fields-help"
      >
        <summary>{{ t('config.quickReplies.fieldHelpTitle') }}</summary>
        <dl>
          <template
            v-for="field in QUICK_REPLY_FIELDS"
            :key="field"
          >
            <dt><code>{{ token(field) }}</code></dt>
            <dd>{{ t(`config.quickReplies.fieldHelp.${FIELD_KEY[field]}`) }}</dd>
          </template>
        </dl>
        <p>{{ t('config.quickReplies.fieldHelpNever') }}</p>
        <section
          v-if="customFieldHelp.length > 0"
          data-part="quick-reply-custom-fields-help"
        >
          <p>{{ t('config.quickReplies.customFieldHelp') }}</p>
          <dl>
            <template
              v-for="entry in customFieldHelp"
              :key="entry.token"
            >
              <dt><code>{{ entry.token }}</code></dt>
              <dd>{{ entry.label }} · {{ entry.customer ? t('config.quickReplies.customFieldCustomer') : t('config.quickReplies.customFieldInternal') }}</dd>
            </template>
          </dl>
        </section>
      </details>

      <figure
        class="qr-editor__preview"
        data-part="quick-reply-preview"
      >
        <figcaption>{{ t('config.quickReplies.preview') }}</figcaption>
        <MessageMarkdown
          v-if="preview !== ''"
          class="qr-editor__body"
          :body="preview"
          :image-source="imageSource"
          :file-href="fileHref"
          :file-unscannable="fileUnscannable"
        />
        <p
          v-else
          class="qr-editor__body"
        >
          {{ t('config.quickReplies.noText') }}
        </p>
      </figure>

      <UiNotice
        v-if="formError"
        tone="error"
        data-part="quick-reply-error"
      >
        {{ formError }}
      </UiNotice>
      <div class="qr-editor__actions">
        <UiButton
          variant="quiet"
          data-part="quick-reply-cancel"
          @click="emit('cancel')"
        >
          {{ reply === undefined ? t('common.cancel') : t('config.quickReplies.close') }}
        </UiButton>
        <UiButton
          type="submit"
          data-part="quick-reply-save"
          :busy="busy"
        >
          {{ reply === undefined ? t('config.quickReplies.create') : t('config.quickReplies.save') }}
        </UiButton>
      </div>
    </form>

    <QuickReplyFiles
      v-if="reply !== undefined"
      :reply="reply"
      :actions="actions"
    />
    <p
      v-else
      class="qr-editor__note"
    >
      {{ t('config.quickReplies.files.afterCreate') }}
    </p>
  </div>
</template>

<style scoped>
.qr-editor {
  display: grid;
  gap: var(--space-5);
  max-width: 56rem;
  min-width: 0;
}

.qr-editor__form {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.qr-editor__title {
  margin: 0;
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

.qr-editor__usage {
  display: grid;
  gap: var(--space-1);
}

.qr-editor__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr-editor__topics {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.qr-editor__topics legend {
  padding: 0 var(--space-1);
  font-weight: 600;
}

.qr-editor__topic-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  grid-auto-rows: max-content; /* a long name keeps its lines in a full list */
  max-height: 16rem;
  overflow-y: auto;
}

.qr-editor__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.qr-editor__help {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr-editor__help summary {
  min-height: var(--tap);
  display: flex;
  align-items: center;
  font-weight: 600;
  cursor: pointer;
}

.qr-editor__help dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0 0 var(--space-2);
}

.qr-editor__help dd {
  margin: 0;
}

.qr-editor__preview {
  margin: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.qr-editor__preview figcaption {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.qr-editor__body {
  margin: var(--space-1) 0 0;
  overflow-wrap: anywhere;
}

.qr-editor__text {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.qr-editor__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.qr-editor__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
}

/* An error said in words on the error ground with its edge, never a colour alone. */
.qr-editor__field-error {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

@media (max-width: 40rem) {
  .qr-editor__help dl {
    grid-template-columns: 1fr;
  }
}
</style>
