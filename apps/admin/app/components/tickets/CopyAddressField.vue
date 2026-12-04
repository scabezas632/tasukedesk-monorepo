<script setup lang="ts">
import { ref, watch } from 'vue';
import { parseCopyAddresses } from '../../utils/copy-addresses';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * The field that adds people to the copy of a ticket (ADR-0141 §3, §4): one address, or several separated by comma. It is not a `<form>`, because the reply composer that holds it is one,
 * and Enter adds instead of sending the reply. It emits the addresses, normalized, and keeps what was typed until the parent calls `reset()` (the «En copia» row empties it once the API accepted
 * the change; the composer at once). A piece that is plainly not an address is said here, before anything is sent; the API stays the authority, and its refusal comes in `error`, a key of the catalog.
 */
const props = withDefaults(defineProps<{ label: string; error?: string | undefined }>(), { error: undefined });
const emit = defineEmits<{ add: [addresses: string[]] }>();
const { t, te } = useI18n();

const text = ref('');
const invalid = ref(false);
watch(text, () => (invalid.value = false));

const message = (): string | undefined => (invalid.value ? t('errors.INVALID_PARTICIPANT_ADDRESS') : props.error === undefined ? undefined : t(te(props.error) ? props.error : 'errors.UNKNOWN'));

function add(): void {
  const { addresses, invalid: bad } = parseCopyAddresses(text.value);
  if (bad) {
    invalid.value = true;
    return;
  }
  if (addresses.length > 0) emit('add', addresses);
}

defineExpose({
  reset: (): void => {
    text.value = '';
    invalid.value = false;
  },
});
</script>

<template>
  <div
    class="copy-field"
    data-part="copy-field"
    @keydown.enter.prevent="add"
  >
    <UiInput
      v-model="text"
      class="copy-field__input"
      :label="label"
      :error="message()"
      type="text"
      autocomplete="off"
    />
    <UiButton
      variant="secondary"
      data-part="copy-add"
      @click="add"
    >
      {{ t('tickets.detail.copyAdd') }}
    </UiButton>
  </div>
</template>

<style scoped>
/* The field and its button on one line; the button sits at the foot of the field, so a message under the field never lifts it. */
.copy-field {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2);
}

.copy-field__input {
  flex: 1 1 14rem;
}
</style>
