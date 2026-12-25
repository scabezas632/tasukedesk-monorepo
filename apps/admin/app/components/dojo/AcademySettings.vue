<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { ACADEMY_TAG, MAX_ACADEMY_NAME, MAX_ACADEMY_URL, isAcademyUrl } from '../../utils/articles';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §8, «Academia» (presentational): the heading the customers read over the articles of the product, and the page of the product where they read them, which a link in a reply opens.
 * Left blank, the academy has no name of its own, and replies link none. `settings` is what is saved, and it replaces what is written only when it changes, or once it was saved.
 */
const props = defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const [name, url] = [ref(''), ref('')];
const wrongUrl = ref(false);
watch(
  () => props.settings.academyName,
  (saved) => (name.value = saved ?? ''),
  { immediate: true },
);
watch(
  () => props.settings.academyUrl,
  (saved) => (url.value = saved ?? ''),
  { immediate: true },
);

async function save(): Promise<void> {
  [name.value, url.value] = [name.value.trim(), url.value.trim()];
  wrongUrl.value = url.value !== '' && !isAcademyUrl(url.value);
  if (wrongUrl.value) return;
  if (!(await action.run({ kind: 'dojo.academy', productId: props.productId, academyName: name.value === '' ? null : name.value, academyUrl: url.value === '' ? null : url.value }))) return;
  await nextTick();
  url.value = props.settings.academyUrl ?? ''; // as the API keeps it, without the article it was copied with
}
</script>

<template>
  <section
    class="academy cfg-card"
    aria-labelledby="academy-settings-title"
    data-part="academy-settings"
  >
    <h2
      id="academy-settings-title"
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
        class="academy__field"
        data-part="academy-name"
        :label="t('dojo.settings.academy.label')"
        :hint="t('dojo.settings.academy.hint')"
        :maxlength="MAX_ACADEMY_NAME"
      />
      <UiInput
        v-model="url"
        class="academy__field"
        data-part="academy-url"
        type="url"
        inputmode="url"
        placeholder="https://"
        :label="t('dojo.settings.academy.url')"
        :hint="t('dojo.settings.academy.urlHint', { product: productName })"
        :error="wrongUrl ? t('dojo.settings.academy.urlInvalid') : undefined"
        :maxlength="MAX_ACADEMY_URL"
      />
      <UiNotice
        v-if="action.error.value"
        tone="error"
        compact
        data-part="academy-settings-error"
      >
        {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
      </UiNotice>
      <UiButton
        type="submit"
        variant="secondary"
        :busy="action.busy.value"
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

.academy__field {
  width: min(100%, 26rem);
}
</style>
