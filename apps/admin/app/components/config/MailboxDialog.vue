<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Mailbox, MailboxMode } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { aliasesOf } from '../../utils/mailboxes';
import type { MailboxProduct } from '../../utils/mailboxes';
import ConfigDialog from './ConfigDialog.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * Registers a support mailbox or changes one (ADR-0048 §3). A new one names its address and whose it is: a product, or (for the administrator of the organization) none, the default
 * mailbox whose mail goes to triage. Its aliases and the subaddressed Reply-To can change later; the address cannot. The API judges every value.
 */
const props = defineProps<{
  open: boolean;
  /** `undefined`: a new mailbox. */
  mailbox: Mailbox | undefined;
  /** The products a new mailbox can belong to; with one only, it is that one (the product screen). */
  products: readonly MailboxProduct[];
  /** The administrator of the organization may register the default mailbox. */
  allowDefault: boolean;
  submit: SubmitAction;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const action = useDialogAction(props.submit);

const DEFAULT = '__default__';
const address = ref('');
const aliases = ref('');
const owner = ref('');
/** Whether a person chose the owner: until then it follows the products, which may arrive after the dialog opened (the list is loading). */
const ownerChosen = ref(false);
const plusAddressing = ref(false);
const mode = ref<MailboxMode>('ACTIVE');
watch(
  () => [props.open, props.mailbox] as const,
  ([open, mailbox]) => {
    if (!open) return;
    action.reset();
    ownerChosen.value = false;
    address.value = mailbox?.address ?? '';
    aliases.value = (mailbox?.aliases ?? []).join('\n');
    owner.value = mailbox === undefined ? (props.products[0]?.id ?? DEFAULT) : (mailbox.productId ?? DEFAULT);
    plusAddressing.value = mailbox?.plusAddressing ?? false;
    mode.value = mailbox?.mode ?? 'ACTIVE';
  },
  { immediate: true },
);
watch(
  () => props.products,
  (products) => {
    if (props.mailbox === undefined && !ownerChosen.value) owner.value = products[0]?.id ?? DEFAULT; // never the default mailbox only because the products were late
  },
);

const modes = computed(() => (['ACTIVE', 'READ_ONLY'] as const).map((value) => ({ value, label: t(`mailboxes.mode.${value}`) })));

const owners = computed(() => [
  ...props.products.map((product) => ({ value: product.id, label: `${product.name} (${product.prefix})` })),
  ...(props.allowDefault ? [{ value: DEFAULT, label: t('mailboxes.form.defaultOwner') }] : []),
]);
const addressError = computed(() => (props.mailbox === undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.value.trim()) ? t('mailboxes.form.addressInvalid') : undefined));

async function save(): Promise<void> {
  if (addressError.value !== undefined) return;
  const list = aliasesOf(aliases.value);
  const done =
    props.mailbox === undefined
      ? await action.run({ kind: 'mailbox.register', address: address.value.trim(), aliases: list, productId: owner.value === DEFAULT ? null : owner.value, plusAddressing: plusAddressing.value, mode: mode.value })
      : await action.run({ kind: 'mailbox.update', mailboxId: props.mailbox.id, aliases: list, plusAddressing: plusAddressing.value, mode: mode.value });
  if (done) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="mailbox === undefined ? t('mailboxes.form.registerTitle') : t('mailboxes.form.editTitle', { address: mailbox.address })"
    :submit-label="mailbox === undefined ? t('mailboxes.form.register') : t('mailboxes.form.save')"
    :busy="action.busy.value"
    :error="action.error.value"
    :disabled="addressError !== undefined"
    @submit="save"
    @close="emit('close')"
  >
    <UiInput
      v-if="mailbox === undefined"
      v-model="address"
      :label="t('mailboxes.form.address')"
      :hint="t('mailboxes.form.addressHint')"
      :error="address === '' ? undefined : addressError"
      type="email"
      data-part="address"
    />
    <UiSelect
      v-if="mailbox === undefined && owners.length > 1"
      v-model="owner"
      @update:model-value="ownerChosen = true"
      :label="t('mailboxes.form.owner')"
      :options="owners"
      data-part="owner"
    />
    <p
      v-if="mailbox === undefined && owner === DEFAULT"
      class="cfg-muted"
      data-part="default-help"
    >
      {{ t('mailboxes.form.defaultHelp') }}
    </p>
    <UiInput
      v-model="aliases"
      :label="t('mailboxes.form.aliases')"
      :hint="t('mailboxes.form.aliasesHint')"
      :rows="3"
      multiline
      data-part="aliases"
    />
    <UiCheckbox
      v-model="plusAddressing"
      :label="t('mailboxes.form.plusAddressing')"
      data-part="plus-addressing"
    />
    <p class="cfg-muted">
      {{ t('mailboxes.form.plusAddressingHelp') }}
    </p>
    <UiSelect
      v-model="mode"
      :label="t('mailboxes.form.mode')"
      :options="modes"
      data-part="mode"
    />
    <p
      class="cfg-muted"
      data-part="mode-help"
    >
      {{ t('mailboxes.form.modeHelp') }}
    </p>
  </ConfigDialog>
</template>
