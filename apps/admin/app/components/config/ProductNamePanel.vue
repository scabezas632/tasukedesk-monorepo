<script setup lang="ts">
import { ref } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanProductName } from '../../utils/products';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The general data of the product for its administrator: its name, which the PRODUCT_ADMIN may change (as the organization administrator may, from Organización › Productos), and its
 * prefix, which never changes (ADR-0018: it is in every ticket number and e-mail thread). Nothing stored is rewritten: later e-mails and the widget read the new name. The API decides.
 */
const props = defineProps<{ productId: string; productName: string; prefix?: string; submit: SubmitAction }>();
const { t } = useI18n();

const NAME_REASON = { EMPTY: 'config.name.empty', TOO_LONG: 'config.name.tooLong' } as const;
const renaming = ref(false);
const renameAction = useDialogAction(props.submit);
const draft = ref('');
const draftError = ref<string>();
function openRename(): void {
  draft.value = props.productName;
  draftError.value = undefined;
  renameAction.reset();
  renaming.value = true;
}
async function rename(): Promise<void> {
  const name = cleanProductName(draft.value);
  if (!name.ok) return void (draftError.value = t(NAME_REASON[name.reason]));
  draftError.value = undefined;
  if (name.value === props.productName) return void (renaming.value = false); // nothing to ask
  if (await renameAction.run({ kind: 'product.rename', productId: props.productId, name: name.value })) renaming.value = false;
}
</script>

<template>
  <section
    class="general cfg-card"
    aria-labelledby="general-title"
  >
    <h2
      id="general-title"
      class="general__title"
    >
      {{ t('config.general.title') }}
    </h2>
    <dl class="general__data">
      <div class="general__item">
        <dt>{{ t('config.general.nameLabel') }}</dt>
        <dd>
          <span
            class="cfg-strong"
            data-part="product-name"
          >{{ productName }}</span>
        </dd>
      </div>
      <div
        v-if="prefix"
        class="general__item"
      >
        <dt>{{ t('config.general.prefixLabel') }}</dt>
        <dd data-part="prefix">
          <span class="general__prefix">{{ prefix }}</span>
          <span class="cfg-muted">{{ t('config.general.prefixFixed') }}</span>
        </dd>
      </div>
    </dl>
    <div>
      <UiButton
        variant="secondary"
        data-part="rename-product"
        @click="openRename"
      >
        {{ t('config.general.rename') }}
      </UiButton>
    </div>

    <ConfigDialog
      :open="renaming"
      :title="t('config.general.renameTitle', { product: productName })"
      :submit-label="t('config.general.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = false"
    >
      <p class="cfg-muted">
        {{ t('config.general.renameText') }}
      </p>
      <UiInput
        v-model="draft"
        :label="t('config.general.nameLabel')"
        required
        :error="draftError"
      />
    </ConfigDialog>
  </section>
</template>

<style scoped>
/* A raised card on the canvas (`.cfg-card`), spaced from the teams below as the other blocks of the screen are. */
.general {
  display: grid;
  gap: var(--space-3);
  margin-block-end: var(--space-4);
}

.general__title {
  margin: 0;
  font-size: var(--text-lg);
}

.general__data {
  display: grid;
  gap: var(--space-2);
  margin: 0;
}

.general__item {
  display: grid;
  gap: var(--space-1);
}

.general__item dt {
  font-weight: 600;
}

.general__item dd {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  margin: 0;
}

.general__prefix {
  font-family: var(--font-title);
  letter-spacing: 0.06em;
}
</style>
