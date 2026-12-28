<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { ACADEMY_TAG, MAX_ACADEMY_NAME, MAX_ACADEMY_URL, isAcademyUrl } from '../../utils/articles';
import UiInput from '../ui/UiInput.vue';
import SettingDialog from './SettingDialog.vue';

/**
 * ADR-0170 §8, «Academia» (presentational): the heading the customers read over the articles of the product, and the page of the product where they read them, which a link in a reply opens.
 * The academy is open once it has that page, or a portal (ADR-0176 §1), where a link goes while no other page is written. Left blank without one, it has no name of its own, and replies link none.
 */
const props = defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t } = useI18n();
const action = useDialogAction(props.submit);
const dialog = useTemplateRef<{ open: () => void }>('dialog');

/** Where a link in a reply opens it. */
const where = computed(() => props.settings.academyUrl ?? props.settings.portal?.url);
const urlHint = computed(() => [t('dojo.settings.academy.urlHint', { product: props.productName }), ...(props.settings.portal ? [t('dojo.settings.academy.urlPortal')] : [])].join(' '));

const [name, url] = [ref(''), ref('')];
const wrongUrl = ref(false);
function fill(): void {
  [name.value, url.value] = [props.settings.academyName ?? '', props.settings.academyUrl ?? ''];
  wrongUrl.value = false;
  action.reset();
}

async function save(): Promise<boolean> {
  [name.value, url.value] = [name.value.trim(), url.value.trim()];
  wrongUrl.value = url.value !== '' && !isAcademyUrl(url.value);
  if (wrongUrl.value) return false;
  const [academyName, academyUrl] = [name.value === '' ? null : name.value, url.value === '' ? null : url.value];
  if (academyName === props.settings.academyName && academyUrl === props.settings.academyUrl) return true;
  return action.run({ kind: 'dojo.academy', productId: props.productId, academyName, academyUrl });
}

defineExpose({ open: (): void => dialog.value?.open() });
</script>

<template>
  <SettingDialog
    ref="dialog"
    data-part="academy-settings"
    :title="t('dojo.settings.academy.title')"
    :purpose="t('dojo.settings.academy.purpose', { product: productName })"
    :on="where !== undefined"
    :state-label="where === undefined ? t('dojo.settings.academy.state.off') : t('dojo.settings.academy.state.on')"
    :first-use="t('dojo.settings.academy.giveAddress')"
    :change="t('dojo.settings.academy.change')"
    :busy="action.busy.value"
    :error="action.error.value"
    :save="save"
    @opened="fill"
  >
    <dl
      v-if="settings.academyName !== null || where !== undefined"
      class="facts"
      data-part="academy-facts"
    >
      <div class="facts__item">
        <dt>{{ t('dojo.settings.academy.facts.name') }}</dt>
        <dd>{{ settings.academyName ?? t('dojo.settings.academy.facts.unnamed') }}</dd>
      </div>
      <div
        v-if="where !== undefined"
        class="facts__item"
      >
        <dt>{{ t('dojo.settings.academy.facts.url') }}</dt>
        <dd>{{ where }}</dd>
      </div>
    </dl>
    <template #fields>
      <p class="cfg-muted">
        {{ t('dojo.settings.academy.text', { product: productName, tag: ACADEMY_TAG }) }}
      </p>
      <UiInput
        v-model="name"
        data-part="academy-name"
        :label="t('dojo.settings.academy.label')"
        :hint="t('dojo.settings.academy.hint')"
        :maxlength="MAX_ACADEMY_NAME"
      />
      <UiInput
        v-model="url"
        data-part="academy-url"
        type="url"
        inputmode="url"
        placeholder="https://"
        :label="t('dojo.settings.academy.url')"
        :hint="urlHint"
        :error="wrongUrl ? t('dojo.settings.academy.urlInvalid') : undefined"
        :maxlength="MAX_ACADEMY_URL"
      />
    </template>
  </SettingDialog>
</template>

<style scoped>
.facts {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  font-size: var(--text-sm);
}

.facts__item {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
}

.facts dt {
  color: var(--color-ink-muted);
}

.facts dd {
  min-width: 0;
  margin: 0;
  font-weight: 700;
  overflow-wrap: anywhere;
}
</style>
