<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { EscalationNoticeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { sampleSubject } from '../../utils/acknowledgement';
import { ESCALATION_NOTICE_FIELDS, escalationNoticeTooLong, MAX_ESCALATION_NOTICE_CHARACTERS, previewEscalationNotice, unknownEscalationNoticeFields } from '../../utils/escalation-notice';
import type { EscalationNoticeField } from '../../utils/escalation-notice';
import { problemMessageKey } from '../../utils/problem';
import { insertField } from '../../utils/template-fields';
import UiButton from '../ui/UiButton.vue';
import ConfigCard from './ConfigCard.vue';
import ConfigFirstUse from './ConfigFirstUse.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * The notice to the customer when their ticket is escalated (ADR-0053 §1-4), with the acknowledgement's design: off by default, the suggested text, a field picker, a
 * preview with the sender and the subject as the customer will see them, in the two cases of the first name (known and unknown), and when it is not sent. The API decides.
 */
const props = withDefaults(defineProps<{ productId: string; productName: string; settings: EscalationNoticeSettings; submit: SubmitAction; /** Tasu in the first use: off when the screen already shows Tasu in another card (once per view). */ tasu?: boolean }>(), { tasu: true });
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
const root = ref<HTMLElement>();

const enabled = ref(false);
const template = ref('');
const load = (settings: EscalationNoticeSettings): void => {
  enabled.value = settings.enabled;
  template.value = settings.template ?? '';
};
watch(() => props.settings, load, { immediate: true });

const unknown = computed(() => unknownEscalationNoticeFields(template.value));
const templateError = computed(() => {
  if (unknown.value.length > 0) return t('config.escalationNotice.templateUnknown', { fields: unknown.value.join(', ') });
  if (escalationNoticeTooLong(template.value)) return t('config.escalationNotice.templateTooLong', { max: MAX_ESCALATION_NOTICE_CHARACTERS });
  if (enabled.value && template.value.trim() === '') return t('config.escalationNotice.templateRequired');
  return undefined;
});
const firstName = computed(() => t('config.escalationNotice.sample.firstName'));
const subject = computed(() => `Re: ${sampleSubject(t('config.escalationNotice.sample.subject'))}`);
/** `{{contact.firstName}}` is empty when the contact has no name (ADR-0053 §2): both readings are previewed, so the text reads well in each. */
const previews = computed(() => {
  const text = template.value.trim();
  const values = { 'ticket.number': t('config.replies.sample.ticket'), 'product.name': props.productName };
  return [
    { part: 'esc-preview-named', label: t('config.escalationNotice.previewWithName', { name: firstName.value }), body: previewEscalationNotice(text, { ...values, 'contact.firstName': firstName.value }) },
    { part: 'esc-preview-unnamed', label: t('config.escalationNotice.previewWithoutName'), body: previewEscalationNotice(text, { ...values, 'contact.firstName': '' }) },
  ];
});
const reasons = ['off', 'channel', 'onePerWindow', 'daily', 'grace', 'ticketState', 'recipient', 'limits', 'readOnly'] as const;
/** vue-i18n reads a dot as a level: the labels of the fields are kept under keys without one. */
const FIELD_LABEL: Readonly<Record<EscalationNoticeField, string>> = { 'ticket.number': 'ticketNumber', 'product.name': 'productName', 'contact.firstName': 'contactFirstName' };

function useDefault(): void {
  template.value = props.settings.defaultTemplate;
}

/** While it is off, the card shows only its first use; the editor appears once that starts (decided 2026-10-20). */
const started = ref(false);
const showEditor = computed(() => props.settings.enabled || started.value);

/** The first use: the editor opens on the default text (an earlier text is kept), still off, with the cursor in it; nothing is saved until «Guardar». */
async function start(): Promise<void> {
  if (template.value.trim() === '') template.value = props.settings.defaultTemplate;
  started.value = true;
  await nextTick();
  root.value?.querySelector<HTMLTextAreaElement>('[data-part="esc-template"] textarea')?.focus();
}

async function insert(field: EscalationNoticeField): Promise<void> {
  const area = root.value?.querySelector<HTMLTextAreaElement>('[data-part="esc-template"] textarea');
  const inserted = insertField(template.value, field, area?.selectionStart);
  template.value = inserted.text;
  if (area === undefined || area === null) return;
  area.value = inserted.text;
  await nextTick();
  area.focus();
  area.setSelectionRange(inserted.caret, inserted.caret);
}

async function save(): Promise<void> {
  if (templateError.value !== undefined) return;
  const text = template.value.trim();
  await action.run({ kind: 'escalationNotice.configure', productId: props.productId, enabled: enabled.value, template: text === '' ? null : text });
}
</script>

<template>
  <ConfigCard
    :title="t('config.escalationNotice.title')"
    :purpose="t('config.escalationNotice.description')"
    :state="settings.enabled ? 'on' : 'off'"
  >
  <div
    ref="root"
    class="esc"
  >
    <ConfigFirstUse
      v-if="!showEditor"
      :tasu="tasu"
    >
      <UiButton
        variant="secondary"
        data-part="esc-start"
        @click="start"
      >
        {{ t('config.escalationNotice.firstUse.action') }}
      </UiButton>
    </ConfigFirstUse>
    <form
      v-if="showEditor"
      class="esc__form"
      data-part="esc-form"
      @submit.prevent="save"
    >
      <UiCheckbox
        v-model="enabled"
        :label="t('config.escalationNotice.enabled')"
        data-part="esc-enabled"
      />

      <div class="esc__tools">
        <UiButton
          type="button"
          variant="secondary"
          data-part="esc-use-default"
          @click="useDefault"
        >
          {{ t('config.escalationNotice.useDefault') }}
        </UiButton>
        <div
          class="esc__fields"
          role="group"
          :aria-label="t('config.escalationNotice.fields')"
        >
          <span class="esc__note">{{ t('config.escalationNotice.fields') }}</span>
          <UiButton
            v-for="field in ESCALATION_NOTICE_FIELDS"
            :key="field"
            type="button"
            variant="secondary"
            :data-part="`esc-field-${field}`"
            @click="insert(field)"
          >
            {{ t(`config.escalationNotice.field.${FIELD_LABEL[field]}`) }}
          </UiButton>
        </div>
      </div>

      <UiInput
        v-model="template"
        :label="t('config.escalationNotice.template')"
        :hint="t('config.escalationNotice.templateHint', { max: MAX_ESCALATION_NOTICE_CHARACTERS })"
        :error="templateError"
        :rows="8"
        multiline
        data-part="esc-template"
      />

      <figure
        class="esc__preview"
        data-part="esc-preview"
      >
        <figcaption>{{ t('config.escalationNotice.preview') }}</figcaption>
        <p class="esc__header">
          {{ t('config.escalationNotice.previewFrom', { name: t('config.replies.sample.team') }) }}
        </p>
        <p class="esc__header">
          {{ t('config.escalationNotice.previewSubject', { subject }) }}
        </p>
        <div
          v-for="item in previews"
          :key="item.part"
          class="esc__case"
          :data-part="item.part"
        >
          <p class="esc__case-label">
            {{ item.label }}
          </p>
          <p class="esc__body">
            {{ item.body === '' ? t('config.escalationNotice.noText') : item.body }}
          </p>
        </div>
      </figure>

      <div
        class="esc__help"
        data-part="esc-not-sent"
      >
        <h3 class="esc__legend">
          {{ t('config.escalationNotice.notSentTitle') }}
        </h3>
        <ul>
          <li
            v-for="reason in reasons"
            :key="reason"
          >
            {{ t(`config.escalationNotice.notSent.${reason}`) }}
          </li>
        </ul>
      </div>

      <div class="esc__actions cfg-card__foot">
        <p
          v-if="action.error.value"
          class="esc__error"
          role="alert"
          data-part="esc-error"
        >
          {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
        </p>
        <UiButton
          type="submit"
          data-part="esc-save"
          :busy="action.busy.value"
          :disabled="templateError !== undefined"
        >
          {{ t('config.escalationNotice.save') }}
        </UiButton>
      </div>
    </form>
  </div>
  </ConfigCard>
</template>

<style scoped>
.esc {
  display: grid;
  gap: var(--space-4);
}


.esc__form {
  display: grid;
  gap: var(--space-4);
}

.esc__tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.esc__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.esc__note,
.esc__help {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.esc__help ul {
  margin: 0;
  padding-inline-start: var(--space-4);
}

.esc__legend {
  margin: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
}

.esc__preview {
  margin: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.esc__preview figcaption {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.esc__header {
  margin: 0;
  font-size: var(--text-sm);
}

.esc__case {
  margin: var(--space-2) 0 0;
}

.esc__case-label {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.esc__body {
  margin: var(--space-1) 0 0;
  white-space: pre-wrap;
}

.esc__actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

/* An error said in words on the error ground with its edge, never a colour alone. */
.esc__error {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}
</style>
