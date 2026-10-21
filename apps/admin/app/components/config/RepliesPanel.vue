<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { ReplySettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { MAX_SIGNATURE_CHARACTERS, previewSignature, SIGNATURE_FIELDS, signatureTooLong, unknownSignatureFields } from '../../utils/reply-settings';
import UiButton from '../ui/UiButton.vue';
import ConfigCard from './ConfigCard.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * How the replies of the product leave (ADR-0008, ADR-0048 §8, decisions P4 and P6): the undo window, the sender name (each option says what it costs), one signature with smart
 * fields only (previewed with sample values; a field the API does not know is named before saving), the quote the reply carries (ADR-0073 §3) and the language of the
 * customer's system texts. The API decides.
 */
const props = defineProps<{ productId: string; productName: string; settings: ReplySettings; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
const ids = { sender: useId(), quote: useId() };

const undoWindow = ref('');
const senderName = ref<ReplySettings['senderName']>('AGENT_AND_PRODUCT');
const signature = ref('');
const customerLanguage = ref<ReplySettings['customerLanguage']>('es');
const quoteMode = ref<ReplySettings['quoteMode']>('NONE');
const load = (settings: ReplySettings): void => {
  undoWindow.value = String(settings.undoWindowSeconds);
  senderName.value = settings.senderName;
  signature.value = settings.signature ?? '';
  customerLanguage.value = settings.customerLanguage;
  // ADR-0073 §3: settings saved before the quote existed read as «Sin cita», as the API reads them.
  quoteMode.value = settings.quoteMode ?? 'NONE';
};
watch(() => props.settings, load, { immediate: true });

const windowSeconds = computed(() => (/^\d{1,2}$/.test(undoWindow.value.trim()) ? Number(undoWindow.value.trim()) : Number.NaN));
const windowError = computed(() => (Number.isInteger(windowSeconds.value) && windowSeconds.value <= 60 ? undefined : t('config.replies.windowInvalid')));
const unknown = computed(() => unknownSignatureFields(signature.value));
const tooLong = computed(() => signatureTooLong(signature.value));
const signatureError = computed(() =>
  unknown.value.length > 0 ? t('config.replies.signatureUnknown', { fields: unknown.value.join(', ') }) : tooLong.value ? t('config.replies.signatureTooLong', { max: MAX_SIGNATURE_CHARACTERS }) : undefined,
);
const sample = computed(() => ({ 'agent.displayName': t('config.replies.sample.agent'), 'product.name': props.productName, 'team.name': t('config.replies.sample.team'), 'ticket.number': t('config.replies.sample.ticket') }));
const preview = computed(() => previewSignature(signature.value.trim(), sample.value));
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

    <UiInput
      v-model="signature"
      :label="t('config.replies.signature')"
      :hint="t('config.replies.signatureHint', { fields: SIGNATURE_FIELDS.map((field) => `{{${field}}}`).join(', ') })"
      :error="signatureError"
      :rows="4"
      multiline
      data-part="signature"
    />
    <figure
      class="replies__preview"
      data-part="signature-preview"
    >
      <figcaption>{{ t('config.replies.preview') }}</figcaption>
      <p>{{ preview === '' ? t('config.replies.noSignature') : preview }}</p>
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
        v-if="action.error.value"
        class="replies__error"
        role="alert"
        data-part="error"
      >
        {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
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
  margin: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
  white-space: pre-wrap;
}

.replies__preview figcaption {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}
</style>
