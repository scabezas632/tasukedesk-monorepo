<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import type { CannedResponse, Topic } from '@tasuke/sdk';
import type { QuickReplyActions } from '../../composables/useQuickReplies';
import { problemMessageKey } from '../../utils/problem';
import { emptyQuickReplyForm, MAX_QUICK_REPLY_SHORTCUT, MAX_QUICK_REPLY_TEXT, previewQuickReply, QUICK_REPLY_FIELDS, quickReplyForm, quickReplyValues } from '../../utils/quick-replies';
import type { FieldError, QuickReplyErrors, QuickReplyField, QuickReplyForm, QuickReplyFormField, QuickReplyRefusal } from '../../utils/quick-replies';
import { insertField } from '../../utils/template-fields';
import { topicRows } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import QuickReplyFiles from './QuickReplyFiles.vue';

/**
 * The form of a quick reply (ADR-0078 §3-§7): its title, an optional shortcut, its usage (forced to internal notes for a specialist team), the topics of the product it
 * belongs to, and its text with the fields it may use, inserted from a picker and previewed with sample values as the agent will see them when inserting it. The files go
 * to a saved reply. The form checks only the shape; the API judges the rest and its refusal is said on the field it names.
 */
const props = defineProps<{ reply?: CannedResponse | undefined; forcedInternal: boolean; topics: readonly Topic[]; productName: string; agentName: string; actions: QuickReplyActions }>();
const emit = defineEmits<{ created: [id: string]; done: []; cancel: [] }>();
const { t, te } = useI18n();
const id = useId();

const form = ref<QuickReplyForm>(props.reply === undefined ? emptyQuickReplyForm() : quickReplyForm(props.reply));
/**
 * A specialist team's reply is offered for notes only (ADR-0078 §3): the select shows it and cannot change. A new one is saved INTERNAL_ONLY; one already saved keeps its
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
const root = ref<HTMLElement>();
onMounted(() => void nextTick(() => heading.value?.focus()));

/** vue-i18n reads a dot as a level: the labels of the fields are kept under keys without one. */
const FIELD_KEY: Readonly<Record<QuickReplyField, string>> = { 'contact.firstName': 'contactFirstName', 'ticket.number': 'ticketNumber', 'product.name': 'productName', 'agent.displayName': 'agentDisplayName' };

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
  if (refused.code === 'INVALID_CANNED_RESPONSE' && refused.reason !== undefined && te(`config.quickReplies.reasons.${refused.reason}`)) return t(`config.quickReplies.reasons.${refused.reason}`);
  return t(problemMessageKey(refused.code, (key) => te(key)));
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

async function insert(field: QuickReplyField): Promise<void> {
  const area = root.value?.querySelector<HTMLTextAreaElement>('[data-part="quick-reply-text"] textarea');
  const inserted = insertField(form.value.text, field, area?.selectionStart);
  form.value.text = inserted.text;
  if (area === undefined || area === null) return;
  area.value = inserted.text;
  await nextTick();
  area.focus();
  area.setSelectionRange(inserted.caret, inserted.caret);
}

async function submit(): Promise<void> {
  if (busy.value) return;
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
  <div
    ref="root"
    class="qr-editor"
  >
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
      <UiInput
        v-model="form.text"
        :label="t('config.quickReplies.text')"
        :hint="t('config.quickReplies.textHint', { max: MAX_QUICK_REPLY_TEXT })"
        :error="fieldError('text')"
        :rows="8"
        multiline
        data-part="quick-reply-text"
      />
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
      </details>

      <figure
        class="qr-editor__preview"
        data-part="quick-reply-preview"
      >
        <figcaption>{{ t('config.quickReplies.preview') }}</figcaption>
        <p class="qr-editor__body">
          {{ preview === '' ? t('config.quickReplies.noText') : preview }}
        </p>
      </figure>

      <p
        v-if="formError"
        class="qr-editor__error"
        role="alert"
        data-part="quick-reply-error"
      >
        {{ formError }}
      </p>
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
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.qr-editor__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
}

/* An error said in words on the error ground with its edge, never a colour alone. */
.qr-editor__error,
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
