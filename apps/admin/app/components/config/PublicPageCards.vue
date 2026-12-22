<script setup lang="ts">
import { computed } from 'vue';
import { PUBLIC_PAGE_TEXT_LIMITS } from '@tasuke/sdk';
import { PAGE_LANGUAGES, PAGE_TEXTS, inheritedSource, optionState, optionValue } from '../../utils/widget-appearance';
import type { PageLanguage, PageOptionKey, PageTextKey, WidgetAppearanceDraft, WidgetAppearanceView, WidgetDraftError, WidgetFieldProblem, WidgetOptionKey } from '../../utils/widget-appearance';
import UiInput from '../ui/UiInput.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiTabs from '../ui/UiTabs.vue';
import ConfigCard from './ConfigCard.vue';
import PublicPageFace from './PublicPageFace.vue';
import WidgetOption from './WidgetOption.vue';

/**
 * ADR-0163 §5: what only the public pages have, as cards of `WidgetAppearancePanel`: the design both pages share, how the survey is rated and the texts, in Spanish and in English,
 * each inherited on its own. It shows the draft and asks its panel for every change.
 */
const props = defineProps<{
  level: 'product' | 'organization';
  draft: WidgetAppearanceDraft;
  view: WidgetAppearanceView;
  invalid: Partial<Record<WidgetOptionKey, WidgetDraftError>>;
  problems: Partial<Record<WidgetOptionKey, WidgetFieldProblem>>;
  /** The language whose texts are open, which the preview speaks. */
  language: PageLanguage;
}>();
const emit = defineEmits<{ set: [key: PageOptionKey | 'theme', value: string]; customize: [key: PageOptionKey | 'theme']; inherit: [key: PageOptionKey | 'theme']; 'update:language': [language: PageLanguage] }>();
const { t } = useI18n();

const custom = (keys: readonly WidgetOptionKey[]): 'configured' | undefined => (keys.some((key) => props.draft[key] !== undefined) ? 'configured' : undefined);
const cards = <T extends string>(path: string, values: readonly T[]): Array<{ value: T; label: string; hint: string }> =>
  values.map((value) => ({ value, label: t(`config.publicPages.${path}.${value}.label`), hint: t(`config.publicPages.${path}.${value}.hint`) }));
/** The options chosen by how they look, each with a sketch. */
const layout = computed(() => [
  { key: 'header' as const, options: cards('layout.headerOption', ['band', 'logo', 'name']) },
  { key: 'background' as const, options: cards('layout.backgroundOption', ['tint', 'surface', 'brand']) },
]);
const ratings = computed(() => cards('rating.option', ['faces', 'numbers']));
const themes = computed(() => (['light', 'dark', 'auto'] as const).map((value) => ({ value, label: t(`config.publicPages.layout.themeOption.${value}`) })));

const textKey = (text: (typeof PAGE_TEXTS)[number]): PageTextKey => `texts.${props.language}.${text}`;
const TEXT_KEYS = PAGE_LANGUAGES.flatMap((language) => PAGE_TEXTS.map((text): PageTextKey => `texts.${language}.${text}`));
/** A text of up to 120 characters is a title, on one line. */
const isTitle = (text: (typeof PAGE_TEXTS)[number]): boolean => PUBLIC_PAGE_TEXT_LIMITS[text] <= 120;
function textError(text: (typeof PAGE_TEXTS)[number]): string | undefined {
  const key = textKey(text);
  if (props.invalid[key] === 'EMPTY_TEXT') return t('config.publicPages.texts.empty');
  return props.invalid[key] !== undefined || props.problems[key] !== undefined ? t('config.publicPages.texts.invalid', { max: PUBLIC_PAGE_TEXT_LIMITS[text] }) : undefined;
}
const selectLanguage = (id: string): void => emit('update:language', id === 'en' ? 'en' : 'es');
</script>

<template>
  <div data-card="layout">
    <ConfigCard
      :title="t('config.publicPages.layout.title')"
      :purpose="t('config.publicPages.layout.purpose')"
      :state="custom(['header', 'background', 'theme'])"
    >
      <WidgetOption
        v-for="{ key, options } in layout"
        :key="key"
        :level="level"
        :option-key="key"
        :label="t(`config.publicPages.layout.${key}`)"
        :state="optionState(draft, key)"
        :source="inheritedSource(view, key)"
        :value="t(`config.publicPages.layout.${key}Option.${optionValue(draft, view, key)}.label`)"
        @customize="emit('customize', key)"
        @inherit="emit('inherit', key)"
      >
        <UiOptionCards
          class="pcards__three"
          :name="`pages-${key}`"
          :legend="t(`config.publicPages.layout.${key}`)"
          :options="options"
          :model-value="optionValue(draft, view, key)"
          @update:model-value="(value) => emit('set', key, value)"
        >
          <template #preview="{ option }">
            <span
              class="pcards__page"
              :data-sketch="`${key}-${option.value}`"
            ><span class="pcards__sheet"><span class="pcards__head" /><span class="pcards__line" /><span class="pcards__line" /></span></span>
          </template>
        </UiOptionCards>
      </WidgetOption>
      <WidgetOption
        :level="level"
        option-key="theme"
        :label="t('config.publicPages.layout.theme')"
        :state="optionState(draft, 'theme')"
        :source="inheritedSource(view, 'theme')"
        :value="t(`config.publicPages.layout.themeOption.${optionValue(draft, view, 'theme')}`)"
        @customize="emit('customize', 'theme')"
        @inherit="emit('inherit', 'theme')"
      >
        <UiSelect
          :label="t('config.publicPages.layout.theme')"
          :options="themes"
          :model-value="optionValue(draft, view, 'theme')"
          @update:model-value="(value) => emit('set', 'theme', value)"
        />
      </WidgetOption>
    </ConfigCard>
  </div>

  <div data-card="rating">
    <ConfigCard
      :title="t('config.publicPages.rating.title')"
      :purpose="t('config.publicPages.rating.purpose')"
      :state="custom(['rating'])"
    >
      <WidgetOption
        :level="level"
        option-key="rating"
        :label="t('config.publicPages.rating.label')"
        :state="optionState(draft, 'rating')"
        :source="inheritedSource(view, 'rating')"
        :value="t(`config.publicPages.rating.option.${optionValue(draft, view, 'rating')}.label`)"
        @customize="emit('customize', 'rating')"
        @inherit="emit('inherit', 'rating')"
      >
        <UiOptionCards
          name="pages-rating"
          :legend="t('config.publicPages.rating.label')"
          :options="ratings"
          :model-value="optionValue(draft, view, 'rating')"
          @update:model-value="(value) => emit('set', 'rating', value)"
        >
          <template #preview="{ option }">
            <span class="pcards__rating"><span
              v-for="value in [2, 3, 4]"
              :key="value"
            ><PublicPageFace
              v-if="option.value === 'faces'"
              :value="value"
            /><template v-else>{{ value - 1 }}</template></span></span>
          </template>
        </UiOptionCards>
      </WidgetOption>
    </ConfigCard>
  </div>

  <div data-card="texts">
    <ConfigCard
      :title="t('config.publicPages.texts.title')"
      :purpose="t('config.publicPages.texts.purpose')"
      :state="custom(TEXT_KEYS)"
    >
      <UiTabs
        data-part="text-languages"
        :label="t('config.publicPages.texts.languages')"
        :tabs="PAGE_LANGUAGES.map((id) => ({ id, label: t(`config.publicPages.texts.${id}`) }))"
        :model-value="language"
        @update:model-value="selectLanguage"
      />
      <div
        class="pcards__texts"
        role="group"
        :aria-label="t(`config.publicPages.texts.${language}`)"
      >
        <WidgetOption
          v-for="text in PAGE_TEXTS"
          :key="textKey(text)"
          :level="level"
          :option-key="textKey(text)"
          :label="t(`config.publicPages.texts.field.${text}`)"
          :state="optionState(draft, textKey(text))"
          :source="inheritedSource(view, textKey(text))"
          :value="optionValue(draft, view, textKey(text))"
          @customize="emit('customize', textKey(text))"
          @inherit="emit('inherit', textKey(text))"
        >
          <UiInput
            :label="t(`config.publicPages.texts.field.${text}`)"
            :hint="t('config.publicPages.texts.limit', { max: PUBLIC_PAGE_TEXT_LIMITS[text] })"
            :multiline="!isTitle(text)"
            :rows="2"
            :maxlength="PUBLIC_PAGE_TEXT_LIMITS[text]"
            :control-attrs="{ lang: language }"
            :error="textError(text)"
            :model-value="optionValue(draft, view, textKey(text))"
            @update:model-value="(value) => emit('set', textKey(text), value)"
          />
        </WidgetOption>
      </div>
    </ConfigCard>
  </div>
</template>

<style scoped>
.pcards__texts {
  display: grid;
  gap: var(--space-4);
}

/* Three short options share one row where the card has room for them, so none is stretched alone on a second one. */
.pcards__three :deep(.option) {
  flex-basis: 11rem;
}

/* A sketch of each design: a sheet on its ground, its header a band, a centred logo or a name. */
.pcards__page {
  display: block;
  padding: var(--space-2) var(--space-4) 0;
  background: color-mix(in srgb, var(--color-action-text) 12%, var(--color-surface));
  border-radius: var(--radius-sm);
}

.pcards__page[data-sketch='background-surface'] {
  background: var(--color-surface);
}

.pcards__page[data-sketch='background-brand'] {
  background: var(--color-action-text);
}

.pcards__sheet {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  height: 3.5rem;
  padding-bottom: var(--space-2);
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-bottom: 0;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
}

.pcards__head {
  height: 0.875rem;
  background: var(--color-action-text);
}

.pcards__page[data-sketch='header-logo'] .pcards__head {
  align-self: center;
  width: 1.75rem;
  margin-top: var(--space-1);
  border-radius: var(--radius-sm);
}

.pcards__page[data-sketch='header-name'] .pcards__head {
  width: 2.5rem;
  height: 0.375rem;
  margin: var(--space-2) var(--space-2) var(--space-1);
  background: var(--color-ink);
  border-radius: 999px;
}

.pcards__line {
  height: 0.375rem;
  margin-inline: var(--space-2);
  background: var(--color-line-strong);
  border-radius: 999px;
}

.pcards__line:last-child {
  width: 50%;
}

.pcards__rating {
  display: flex;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
}

.pcards__rating span {
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  font-size: 0.8125rem;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
