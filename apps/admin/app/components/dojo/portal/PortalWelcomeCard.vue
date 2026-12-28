<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';
import { MAX_PORTAL_LINKS } from '../../../utils/academy-portal';
import type { PortalDraft, PortalField, PortalLanguage, PortalLinkDraft, PortalLocale } from '../../../utils/academy-portal';
import ConfigCard from '../../config/ConfigCard.vue';
import UiButton from '../../ui/UiButton.vue';
import UiInput from '../../ui/UiInput.vue';
import UiSelect from '../../ui/UiSelect.vue';
import UiTabs from '../../ui/UiTabs.vue';

/**
 * ADR-0176 §3 (presentational): the words of the portal, in its language, or in both behind tabs. A group is named here (`named` undefined); a product by its academy, which is named in the settings.
 * Nothing is cut as it is typed: a passed limit is said.
 */
const props = defineProps<{ draft: PortalDraft; locale: PortalLocale; written: readonly PortalLocale[]; errors: Partial<Record<PortalField, string>>; named?: { readonly title: string; readonly to: string } | undefined }>();
const emit = defineEmits<{ change: [changes: Partial<PortalDraft>]; 'update:locale': [locale: PortalLocale] }>();
const { t } = useI18n();

const LANGUAGES: readonly PortalLanguage[] = ['es', 'en', 'browser'];
const languages = computed(() => LANGUAGES.map((value) => ({ value, label: t(`dojo.portal.welcome.languages.${value}`) })));
const choose = (value: string): void => {
  const language = LANGUAGES.find((each) => each === value);
  if (language) emit('change', { language });
};
const tabs = computed(() => props.written.map((id) => ({ id, label: t(`dojo.portal.welcome.languages.${id}`) })));
/** What is left blank in English is read in Spanish, and the other way round. */
const fallback = computed(() => (props.written.length > 1 ? t(`dojo.portal.welcome.fallback.${props.locale}`) : undefined));

const root = useTemplateRef<HTMLElement>('root');
const focus = async (selector: string): Promise<void> => {
  await nextTick();
  root.value?.querySelector<HTMLElement>(selector)?.focus();
};
function addLink(): void {
  const { links } = props.draft;
  const id = Math.max(-1, ...links.map((link) => link.id)) + 1;
  emit('change', { links: [...links, { id, label: { es: '', en: '' }, url: '' }] });
  void focus(`[data-part="portal-link-label-${links.length}"] input`);
}
function removeLink(id: number): void {
  emit('change', { links: props.draft.links.filter((link) => link.id !== id) });
  void focus('[data-part="portal-add-link"]');
}
const changeLink = (id: number, changes: Partial<PortalLinkDraft>): void => emit('change', { links: props.draft.links.map((link) => (link.id === id ? { ...link, ...changes } : link)) });
</script>

<template>
  <div ref="root">
    <ConfigCard
      :title="t('dojo.portal.welcome.title')"
      :purpose="t('dojo.portal.welcome.purpose')"
    >
      <p
        v-if="named"
        data-part="portal-named"
      >
        {{ t('dojo.portal.welcome.named', { name: named.title }) }}
        <NuxtLink :to="named.to">
          {{ t('dojo.portal.welcome.rename') }}
        </NuxtLink>
      </p>
      <UiInput
        v-else
        data-part="portal-name"
        :label="t('dojo.portal.welcome.name')"
        :hint="t('dojo.portal.welcome.nameHint')"
        :model-value="draft.name"
        :error="errors.name"
        @update:model-value="emit('change', { name: $event })"
      />
      <UiSelect
        data-part="portal-language"
        :label="t('dojo.portal.welcome.language')"
        :options="languages"
        :model-value="draft.language"
        @update:model-value="choose"
      />
      <UiTabs
        v-if="written.length > 1"
        :tabs="tabs"
        :label="t('dojo.portal.welcome.textsLanguage')"
        :model-value="locale"
        @update:model-value="emit('update:locale', $event === 'en' ? 'en' : 'es')"
      />
      <UiInput
        :key="`title-${locale}`"
        data-part="portal-title"
        :label="t('dojo.portal.welcome.heading')"
        :hint="fallback ?? t('dojo.portal.welcome.headingHint')"
        :model-value="draft.title[locale]"
        :error="errors[`title.${locale}`]"
        :control-attrs="{ lang: locale }"
        @update:model-value="emit('change', { title: { ...draft.title, [locale]: $event } })"
      />
      <UiInput
        :key="`text-${locale}`"
        data-part="portal-text"
        multiline
        :label="t('dojo.portal.welcome.text')"
        :hint="fallback ?? t('dojo.portal.welcome.textHint')"
        :model-value="draft.text[locale]"
        :error="errors[`text.${locale}`]"
        :control-attrs="{ lang: locale }"
        @update:model-value="emit('change', { text: { ...draft.text, [locale]: $event } })"
      />
      <fieldset class="links">
        <legend>{{ t('dojo.portal.welcome.links') }}</legend>
        <p class="cfg-muted links__hint">
          {{ t('dojo.portal.welcome.linksHint', { max: MAX_PORTAL_LINKS }) }}
        </p>
        <div
          v-for="(link, index) in draft.links"
          :key="link.id"
          class="links__row"
          role="group"
          :aria-label="t('dojo.portal.welcome.linkOf', { number: index + 1 })"
        >
          <UiInput
            :key="locale"
            :data-part="`portal-link-label-${index}`"
            :label="t('dojo.portal.welcome.linkLabel')"
            :model-value="link.label[locale]"
            :error="errors[`links.${index}.label.${locale}`]"
            :control-attrs="{ lang: locale }"
            @update:model-value="changeLink(link.id, { label: { ...link.label, [locale]: $event } })"
          />
          <UiInput
            type="url"
            :data-part="`portal-link-url-${index}`"
            :label="t('dojo.portal.welcome.linkUrl')"
            :model-value="link.url"
            :error="errors[`links.${index}.url`]"
            @update:model-value="changeLink(link.id, { url: $event })"
          />
          <UiButton
            variant="quiet"
            class="links__remove"
            :data-part="`portal-remove-link-${index}`"
            :aria-label="t('dojo.portal.welcome.removeLinkOf', { number: index + 1 })"
            @click="removeLink(link.id)"
          >
            {{ t('dojo.portal.welcome.removeLink') }}
          </UiButton>
        </div>
        <UiButton
          v-if="draft.links.length < MAX_PORTAL_LINKS"
          variant="secondary"
          class="links__add"
          data-part="portal-add-link"
          @click="addLink"
        >
          {{ t('dojo.portal.welcome.addLink') }}
        </UiButton>
      </fieldset>
    </ConfigCard>
  </div>
</template>

<style scoped>
.links {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  container-type: inline-size;
}

.links legend {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.links__hint {
  font-size: var(--text-sm);
}

.links__row {
  display: grid;
  gap: var(--space-2);
}

.links__remove,
.links__add {
  justify-self: start;
}

/* One line for each where its address has room; the button beside the fields, under their labels, also while an error makes them taller. */
@container (min-width: 30rem) {
  .links__row {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) auto;
    align-items: start;
  }

  .links__remove {
    margin-top: calc(var(--text-sm) * 1.5 + var(--space-1));
  }
}
</style>
