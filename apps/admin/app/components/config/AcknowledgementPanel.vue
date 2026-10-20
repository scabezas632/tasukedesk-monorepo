<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { AcknowledgementSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { ACKNOWLEDGEMENT_FIELDS, acknowledgementTooLong, MAX_ACKNOWLEDGEMENT_CHARACTERS, previewAcknowledgement, sampleSubject, unknownAcknowledgementFields } from '../../utils/acknowledgement';
import { insertField } from '../../utils/template-fields';
import type { AcknowledgementField } from '../../utils/acknowledgement';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import ConfigCard from './ConfigCard.vue';
import ConfigFirstUse from './ConfigFirstUse.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * The acknowledgement of new e-mail tickets (ADR-0050 §1-3): off by default, a guided editor (the default text in the customer's language to start from, a field picker so
 * nobody types the braces, a preview with the sender and the subject as the customer will see them) and what keeps it from being sent. The API decides.
 */
const props = withDefaults(defineProps<{ productId: string; productName: string; settings: AcknowledgementSettings; submit: SubmitAction; /** Tasu in the first use: off when the screen already shows Tasu in another card (once per view). */ tasu?: boolean }>(), { tasu: true });
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
const root = ref<HTMLElement>();

const enabled = ref(false);
const template = ref('');
const load = (settings: AcknowledgementSettings): void => {
  enabled.value = settings.enabled;
  template.value = settings.template ?? '';
};
watch(() => props.settings, load, { immediate: true });

const unknown = computed(() => unknownAcknowledgementFields(template.value));
const templateError = computed(() => {
  if (unknown.value.length > 0) return t('config.acknowledgement.templateUnknown', { fields: unknown.value.join(', ') });
  if (acknowledgementTooLong(template.value)) return t('config.acknowledgement.templateTooLong', { max: MAX_ACKNOWLEDGEMENT_CHARACTERS });
  if (enabled.value && template.value.trim() === '') return t('config.acknowledgement.templateRequired');
  return undefined;
});
const sample = computed(() => ({ 'ticket.number': t('config.replies.sample.ticket'), 'ticket.subject': sampleSubject(t('config.acknowledgement.sample.subject')), 'product.name': props.productName }));
const preview = computed(() => previewAcknowledgement(template.value.trim(), sample.value));
const reasons = ['unauthenticated', 'automatic', 'triage', 'readOnly', 'limits'] as const;
/** vue-i18n reads a dot as a level: the labels of the fields are kept under keys without one. */
const FIELD_LABEL: Readonly<Record<AcknowledgementField, string>> = { 'ticket.number': 'ticketNumber', 'ticket.subject': 'ticketSubject', 'product.name': 'productName' };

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
  root.value?.querySelector<HTMLTextAreaElement>('[data-part="ack-template"] textarea')?.focus();
}

async function insert(field: AcknowledgementField): Promise<void> {
  const area = root.value?.querySelector<HTMLTextAreaElement>('[data-part="ack-template"] textarea');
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
  await action.run({ kind: 'acknowledgement.configure', productId: props.productId, enabled: enabled.value, template: text === '' ? null : text });
}
</script>

<template>
  <ConfigCard
    :title="t('config.acknowledgement.title')"
    :purpose="t('config.acknowledgement.description')"
    :state="settings.enabled ? 'on' : 'off'"
  >
  <div
    ref="root"
    class="ack"
  >
    <ConfigFirstUse
      v-if="!showEditor"
      :tasu="tasu"
    >
      <UiButton
        variant="secondary"
        data-part="ack-start"
        @click="start"
      >
        {{ t('config.acknowledgement.firstUse.action') }}
      </UiButton>
    </ConfigFirstUse>
    <form
      v-if="showEditor"
      class="ack__form"
      data-part="ack-form"
      @submit.prevent="save"
    >
      <UiCheckbox
        v-model="enabled"
        :label="t('config.acknowledgement.enabled')"
        data-part="ack-enabled"
      />

      <div class="ack__tools">
        <UiButton
          type="button"
          variant="secondary"
          data-part="ack-use-default"
          @click="useDefault"
        >
          {{ t('config.acknowledgement.useDefault') }}
        </UiButton>
        <div
          class="ack__fields"
          role="group"
          :aria-label="t('config.acknowledgement.fields')"
        >
          <span class="ack__note">{{ t('config.acknowledgement.fields') }}</span>
          <UiButton
            v-for="field in ACKNOWLEDGEMENT_FIELDS"
            :key="field"
            type="button"
            variant="secondary"
            :data-part="`ack-field-${field}`"
            @click="insert(field)"
          >
            {{ t(`config.acknowledgement.field.${FIELD_LABEL[field]}`) }}
          </UiButton>
        </div>
      </div>

      <UiInput
        v-model="template"
        :label="t('config.acknowledgement.template')"
        :hint="t('config.acknowledgement.templateHint', { max: MAX_ACKNOWLEDGEMENT_CHARACTERS })"
        :error="templateError"
        :rows="8"
        multiline
        data-part="ack-template"
      />

      <figure
        class="ack__preview"
        data-part="ack-preview"
      >
        <figcaption>{{ t('config.acknowledgement.preview') }}</figcaption>
        <p class="ack__header">
          {{ t('config.acknowledgement.previewFrom', { name: t('config.replies.sample.team') }) }}
        </p>
        <p class="ack__header">
          {{ t('config.acknowledgement.previewSubject', { subject: `Re: ${sample['ticket.subject']}` }) }}
        </p>
        <p class="ack__body">
          {{ preview === '' ? t('config.acknowledgement.noText') : preview }}
        </p>
      </figure>

      <div
        class="ack__help"
        data-part="ack-not-sent"
      >
        <h3 class="ack__legend">
          {{ t('config.acknowledgement.notSentTitle') }}
        </h3>
        <ul>
          <li
            v-for="reason in reasons"
            :key="reason"
          >
            {{ t(`config.acknowledgement.notSent.${reason}`) }}
          </li>
        </ul>
      </div>

      <div class="ack__actions cfg-card__foot">
        <p
          v-if="action.error.value"
          class="ack__error"
          role="alert"
          data-part="ack-error"
        >
          {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
        </p>
        <UiButton
          type="submit"
          data-part="ack-save"
          :busy="action.busy.value"
          :disabled="templateError !== undefined"
        >
          {{ t('config.acknowledgement.save') }}
        </UiButton>
      </div>
    </form>
  </div>
  </ConfigCard>
</template>

<style scoped>
.ack {
  display: grid;
  gap: var(--space-4);
}


.ack__form {
  display: grid;
  gap: var(--space-4);
}

.ack__tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.ack__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.ack__note,
.ack__help {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.ack__help ul {
  margin: 0;
  padding-inline-start: var(--space-4);
}

.ack__legend {
  margin: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
}

.ack__preview {
  margin: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.ack__preview figcaption {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.ack__header {
  margin: 0;
  font-size: var(--text-sm);
}

.ack__body {
  white-space: pre-wrap;
}

.ack__actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

/* An error said in words on the error ground with its edge, never a colour alone. */
.ack__error {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}
</style>
