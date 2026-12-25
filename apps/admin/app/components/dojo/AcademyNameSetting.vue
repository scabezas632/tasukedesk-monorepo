<script setup lang="ts">
import { ref, watch } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { ACADEMY_TAG, MAX_ACADEMY_NAME } from '../../utils/articles';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §8, «Nombre de la academia» (presentational): the heading the customers read over the articles of the product; left blank, the academy has no name of its own. `settings` is
 * what is saved, and it replaces what is written only when the saved name changes. `saving`: a change of the settings is on its way, this one or another.
 */
const props = defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; saving: boolean; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const name = ref('');
watch(
  () => props.settings.academyName,
  (saved) => (name.value = saved ?? ''),
  { immediate: true },
);

const save = (): void => {
  name.value = name.value.trim();
  void action.run({ kind: 'dojo.academyName', productId: props.productId, settings: { ...props.settings, academyName: name.value === '' ? null : name.value } });
};
</script>

<template>
  <section
    class="academy cfg-card"
    aria-labelledby="academy-name-title"
    data-part="academy-name"
  >
    <h2
      id="academy-name-title"
      class="academy__title"
    >
      {{ t('dojo.settings.academy.title') }}
    </h2>
    <p class="academy__text cfg-muted">
      {{ t('dojo.settings.academy.text', { product: productName, tag: ACADEMY_TAG }) }}
    </p>
    <form
      class="academy__form"
      novalidate
      @submit.prevent="save"
    >
      <UiInput
        v-model="name"
        class="academy__name"
        :label="t('dojo.settings.academy.label')"
        :hint="t('dojo.settings.academy.hint')"
        :maxlength="MAX_ACADEMY_NAME"
      />
      <UiNotice
        v-if="action.error.value"
        tone="error"
        compact
        data-part="academy-name-error"
      >
        {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
      </UiNotice>
      <UiButton
        type="submit"
        variant="secondary"
        :busy="action.busy.value"
        :disabled="saving"
      >
        {{ t('common.save') }}
      </UiButton>
    </form>
  </section>
</template>

<style scoped>
.academy,
.academy__form {
  display: grid;
  gap: var(--space-3);
}

.academy__title,
.academy__text {
  margin: 0;
}

.academy__title {
  font-size: var(--text-lg);
}

.academy__text {
  max-width: 65ch;
}

.academy__form {
  justify-items: start;
}

.academy__name {
  width: min(100%, 26rem);
}
</style>
