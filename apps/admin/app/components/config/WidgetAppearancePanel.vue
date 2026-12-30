<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BRAND_COLOR_ROLES, WIDGET_COLOR_ROLES } from '@tasuke/sdk';
import type { BrandColorRole, WidgetPalette } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { TASU_CATEGORIES } from '../../utils/tasu';
import { pushToast } from '../../utils/toasts';
import {
  WIDGET_COLOR_KEYS,
  customizeOption,
  customizePalette,
  draftErrors,
  widgetDraftOf,
  inheritOption,
  inheritedLogoSource,
  inheritedSource,
  isDraftDirty,
  optionState,
  optionValue,
  resolvedPages,
  resolvedPreview,
  saveBodyOf,
  setOption,
  textPathOf,
  widgetAppearanceRefusal,
  widgetContrastAdvice,
  widgetProductWarnings,
} from '../../utils/widget-appearance';
import type {
  AppearanceOptions,
  BrandSurface,
  PageLanguage,
  PageOptionKey,
  PageTextKey,
  WidgetAppearanceDraft,
  WidgetAppearanceRefusal,
  WidgetAppearanceView,
  WidgetColorKey,
  WidgetContrastAdvice,
  WidgetDraftValue,
  WidgetFieldProblem,
  WidgetOptionKey,
  WidgetView,
} from '../../utils/widget-appearance';
import UiButton from '../ui/UiButton.vue';
import UiColorField from '../ui/UiColorField.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import UiTabs from '../ui/UiTabs.vue';
import UiTasu from '../ui/UiTasu.vue';
import BrandPreview from './BrandPreview.vue';
import ConfigCard from './ConfigCard.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import PublicPageCards from './PublicPageCards.vue';
import PublicPagesPreview from './PublicPagesPreview.vue';
import WidgetLogoField from './WidgetLogoField.vue';
import WidgetOption from './WidgetOption.vue';
import WidgetPreview from './WidgetPreview.vue';

type Theme = WidgetPalette;
/** The contrast line of a colour field (`UiColorField`'s `state`). */
interface ContrastLine {
  readonly kind: 'pass' | 'warn';
  readonly text: string;
}
/**
 * ADR-0163 §4: with `kind="brand"` it edits a brand (logos, colours and radius) and previews every surface that wears it; with `kind="publicPages"`, the survey and the
 * form of the missing fields. The «Widget» and «Páginas públicas» pages lead with what is only
 * theirs, then say which brand they wear and let it be replaced there.
 *
 * ADR-0107 §17, §20–§22, the product «Widget» page and the organization's «Apariencia del widget»: one level's own options as a draft over what it inherits,
 * summary cards, the live preview and «Guardar cambios» in the page header. The draft lives here (`utils/widget-appearance.ts`); the page passes the calls
 * to the BFF, each answering the new view (the organization's read through `organizationWidgetView`, with nothing above it but the Tasuke defaults). A logo goes
 * at once and keeps the draft; a save replaces the level's options. ADR-0119: a save is never refused for contrast. Every view (read or saved) carries the pairs
 * below their recommended contrast, which show as warnings beside their colours while those colours keep their saved value, and the organization's view lists the
 * products that inherit it below their contrast. The rules stay the API's: nothing here measures a contrast.
 */
const props = defineProps<{
  /** Whose appearance this is (a product, or the organization): a view of another one replaces the draft instead of merging into it. */
  subject: string;
  /** The name the preview shows: the product's, or a generic one on the organization's page. */
  productName: string;
  view: WidgetAppearanceView;
  logoUrl: (theme: Theme, ref: string) => string;
  save: (body: AppearanceOptions) => Promise<WidgetAppearanceView>;
  uploadLogo: (theme: Theme, file: File) => Promise<WidgetAppearanceView>;
  removeLogo: (theme: Theme) => Promise<WidgetAppearanceView>;
  /** Whose options these are: the organization's have nothing above them but the Tasuke defaults, which their way back says. */
  level?: 'product' | 'organization';
  /** What is edited: the options of the widget, those of the public pages, or a brand (ADR-0163 §1, §5). */
  kind?: 'widget' | 'publicPages' | 'brand';
  /** The page of the brand this surface wears, for its link; a brand has none. */
  brandPage?: string;
}>();
const isBrand = computed(() => props.kind === 'brand');
const isPages = computed(() => props.kind === 'publicPages');
/** The words that name what is edited: its own when it has them, else the widget's. */
const words = (path: string): string => t(`config.${props.kind ?? 'widget'}.${path}`);
const { t, te, locale } = useI18n();

/** The themes of a view with a colour below its contrast, light first. */
const warnedThemes = (view: WidgetAppearanceView): Theme[] => (['light', 'dark'] as const).filter((theme) => Object.keys(widgetContrastAdvice(view).fields).some((key) => key.startsWith(`colors.${theme}.`)));
/** The tab a view opens on: the first theme with a warning, so it is in sight; light otherwise. */
const warnedTheme = (view: WidgetAppearanceView): Theme | undefined => warnedThemes(view)[0];

const current = ref(props.view);
const draft = ref<WidgetAppearanceDraft>(widgetDraftOf(props.view));
const colorTab = ref<Theme>(warnedTheme(props.view) ?? 'light');
const saving = ref(false);
const attempted = ref(false);
const refusal = ref<WidgetAppearanceRefusal>();
const suggested = ref(false);
const logoBusy = ref<Theme>();
const logoErrors = ref<Partial<Record<Theme, string>>>({});

const preview = computed(() => resolvedPreview(draft.value, current.value));
const pages = computed(() => resolvedPages(draft.value, current.value));
/** What wears the brand in its preview: the cover of the academy as soon as its highlight changes, which nothing else shows (ADR-0182 §1). */
const surface = ref<BrandSurface>('widget');
/** The screen of the widget in the preview of a brand: the one with Tasu as soon as its category changes (ADR-0185 §1). */
const widgetView = ref<WidgetView>('home');
/** The language of the texts being written, which the preview of the public pages speaks. */
const language = ref<PageLanguage>('es');
const dirty = computed(() => isDraftDirty(draft.value, current.value));

/**
 * A new view of the same subject (the page read it again): with nothing unsaved the draft follows it; with unsaved edits only what the subject inherits and has
 * saved follows, and the edits stay, so a read never throws away what the admin typed. A view of another subject (another product, or the organization) starts
 * over from that view: the old edits, refusal and logo errors were about something else.
 */
watch(
  () => [props.subject, props.view] as const,
  ([subject, view], [previous]) => {
    const keep = subject === previous && dirty.value;
    current.value = view;
    if (keep) return;
    draft.value = widgetDraftOf(view);
    if (subject === previous) return;
    colorTab.value = warnedTheme(view) ?? 'light';
    attempted.value = false;
    refusal.value = undefined;
    suggested.value = false;
    logoErrors.value = {};
  },
);
const invalid = computed(() => (attempted.value ? draftErrors(draft.value) : {}));

const stateOf = (key: WidgetOptionKey) => optionState(draft.value, key);
const sourceOf = (key: WidgetOptionKey) => inheritedSource(current.value, key);
const valueOf = <K extends WidgetOptionKey>(key: K): WidgetDraftValue<K> => optionValue(draft.value, current.value, key);
const problemOf = (key: WidgetOptionKey): WidgetFieldProblem | undefined => refusal.value?.fields[key];
/** The contrast warnings of the saved view, put on their colours; the organization's also lists the products that inherit it below their contrast. */
const advice = computed(() => widgetContrastAdvice(current.value));
const productWarnings = computed(() => widgetProductWarnings(current.value));
const warned = computed(() => advice.value.unplaced || Object.keys(advice.value.fields).length > 0);

function forget(key: WidgetOptionKey): void {
  if (refusal.value?.fields[key] === undefined) return;
  const fields = { ...refusal.value.fields };
  delete fields[key];
  refusal.value = { ...refusal.value, fields };
}
function set<K extends WidgetOptionKey>(key: K, value: WidgetDraftValue<K>): void {
  draft.value = setOption(draft.value, key, value);
  forget(key);
  show(key);
}
function show(key: WidgetOptionKey): void {
  if (key.endsWith('.highlight')) surface.value = 'academy';
  if (key !== 'tasuCategory') return;
  surface.value = 'widget';
  widgetView.value = 'empty';
}
/** A choice of the cards of the public pages, whose controls only offer the values of their option. */
const setPage = (key: PageOptionKey | 'theme', value: string): void => set(key, value);
const customize = (key: WidgetOptionKey): void => {
  draft.value = customizeOption(draft.value, key, current.value);
  show(key);
};
function inherit(key: WidgetOptionKey): void {
  draft.value = inheritOption(draft.value, key);
  forget(key);
}
function useSuggestion(key: WidgetColorKey, color: string): void {
  set(key, color);
  suggested.value = true;
}
function restorePalette(): void {
  for (const key of WIDGET_COLOR_KEYS) inherit(key);
}
/** The colours of the page: a brand has the highlight too. */
const roles = computed((): readonly BrandColorRole[] => (isBrand.value ? BRAND_COLOR_ROLES : WIDGET_COLOR_ROLES));
/** «Personalizar colores»: every colour of the open tab becomes the product's own, at the value the preview shows. Offered while one of them still inherits: a highlight that nobody chose has none to give. */
const tabInherits = computed(() => roles.value.some((role) => stateOf(colorKey(role)) === 'inherited' && valueOf(colorKey(role)) !== ''));
function customizeTab(): void {
  draft.value = customizePalette(draft.value, colorTab.value, current.value, roles.value);
}

/**
 * «Configurado» while the card holds an option of the product's own; a card that inherits everything has no tag. (The words «Personalizada» / «Heredada» need
 * `ConfigCard` to pass a `label` to its tag, a change of a shared component left to its own task.)
 */
const cardState = (keys: readonly WidgetOptionKey[], extra = false): 'configured' | undefined => (extra || keys.some((key) => stateOf(key) === 'custom') ? 'configured' : undefined);
const ownLogo = (theme: Theme): boolean => current.value.options.logo?.[theme] !== undefined;
const brandState = computed(() => cardState([], ownLogo('light') || ownLogo('dark')));
const piecesState = computed(() => cardState(['font', 'tasu', 'seal']));
const colorsState = computed(() => cardState(WIDGET_COLOR_KEYS));
const shapeState = computed(() => cardState(['radius']));
const modeState = computed(() => cardState(['variant', 'theme']));
const tasuState = computed(() => cardState(['tasuCategory']));

// The colours of the open tab.
const colorKey = (role: BrandColorRole): WidgetColorKey => `colors.${colorTab.value}.${role}`;
const selectTab = (id: string): void => {
  colorTab.value = id === 'dark' ? 'dark' : 'light';
};
const ratio = (value: number): string => new Intl.NumberFormat(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
const colorError = (key: WidgetColorKey): string | undefined => (problemOf(key) !== undefined || invalid.value[key] !== undefined ? t('common.colorField.invalid') : undefined);
/** Whether the colour still shows what was saved: the warnings of the saved view are about that value, and a new one is measured on the next save. */
const asSaved = (role: BrandColorRole): boolean => preview.value.colors[colorTab.value][role] === current.value.resolved.colors[colorTab.value][role];
/** The warnings of a colour as saved; none once it changes, since they were measured on the saved value. */
const adviceOf = (key: WidgetColorKey, role: BrandColorRole): WidgetContrastAdvice | undefined => (asSaved(role) ? advice.value.fields[key] : undefined);
/** «No llega al contraste recomendado: …» with the API's figure for the first pair, as one sentence. */
function warningText(found: WidgetContrastAdvice): string {
  const pairs = found.warnings.map((warning) => t(`config.widget.colors.pair.${warning.pair}`)).join(', ');
  const [first] = found.warnings;
  const figure = first === undefined ? '' : ` ${t('config.widget.colors.fail', { ratio: ratio(first.ratio), required: ratio(first.required) })}`;
  return `${t('config.widget.colors.warning', { pairs })}${figure}`;
}
const warningOf = (key: WidgetColorKey, role: BrandColorRole): string | undefined => {
  const found = adviceOf(key, role);
  return found === undefined ? undefined : warningText(found);
};
/** The contrast line: the warning of a colour as saved below its contrast, a check for one as saved that passes, and «Se comprueba al guardar» for a new one. */
function colorState(key: WidgetColorKey, role: BrandColorRole): ContrastLine | 'pending' {
  if (!asSaved(role)) return 'pending';
  const warning = warningOf(key, role);
  return warning === undefined ? { kind: 'pass', text: t('config.widget.colors.pass') } : { kind: 'warn', text: warning };
}
const suggestionOf = (key: WidgetColorKey, role: BrandColorRole): string | undefined => adviceOf(key, role)?.suggestion;
const colorFieldState = (key: WidgetColorKey, role: BrandColorRole): ContrastLine | undefined => {
  const state = colorState(key, role);
  return state === 'pending' ? undefined : state;
};
const onColorInput = (key: WidgetColorKey, role: BrandColorRole, value: string): void => (suggestionOf(key, role) === value ? useSuggestion(key, value) : set(key, value));
const THEMES = ['light', 'dark'] as const;
const SWITCHES = ['tasu', 'seal'] as const;

const radiusError = computed(() => (invalid.value.radius !== undefined || problemOf('radius') !== undefined ? t('config.widget.shape.radiusInvalid') : undefined));
const fontOptions = computed(() => (['brand', 'host'] as const).map((value) => ({ value, label: t(`config.widget.shape.fontOption.${value}.label`), hint: t(`config.widget.shape.fontOption.${value}.hint`) })));
const variantOptions = computed(() => (['case', 'chat'] as const).map((value) => ({ value, label: t(`config.widget.mode.variantOption.${value}.label`), hint: t(`config.widget.mode.variantOption.${value}.hint`) })));
const themeOptions = computed(() => (['light', 'dark', 'auto'] as const).map((value) => ({ value, label: t(`config.widget.mode.themeOption.${value}`) })));
const tasuOptions = computed(() => TASU_CATEGORIES.map((value) => ({ value, label: t(`config.brand.tasu.category.${value}.label`), hint: t(`config.brand.tasu.category.${value}.hint`) })));
/** What a customer sees of Tasu, which is what tells one category from another. */
const TASU_SHOWN = ['inbox-zero', 'searching', 'fixing'] as const;
const shown = (value: boolean): string => t(value ? 'config.widget.brand.shown' : 'config.widget.brand.hidden');

/** The ground a logo is shown on: the header's, or the card's when the pages have no band. */
const logoGround = (theme: Theme): string => (isPages.value && pages.value.header !== 'band' ? pages.value.colors[theme].surface : preview.value.colors[theme].headerBackground);

// The logo the widget shows in a theme, through the BFF: a missing dark one is the light one (§21), which only the light route serves.
function logoSrc(theme: Theme): string | null {
  const ref = current.value.resolved.logo[theme];
  if (ref === null) return null;
  const ownTheme = theme === 'light' || current.value.options.logo?.dark !== undefined || inheritedLogoSource(current.value, 'dark') !== undefined ? theme : 'light';
  return props.logoUrl(ownTheme, ref);
}
/** What takes every colour back: to the brand on a «Widget» page, to the organization's on a product's brand, to the Tasuke palette on the organization's. */
const resetLabel = computed(() => t(`config.widget.colors.${!isBrand.value ? 'resetToBrand' : props.level === 'organization' ? 'reset' : 'resetToOrganization'}`));
/** The brand the widget wears: the product's once it sets something, else the organization's. */
const wornBrand = computed(() => t(`config.widget.worn.${Object.keys(current.value.brand ?? {}).length > 0 ? 'product' : 'organization'}`));

async function changeLogo(theme: Theme, change: () => Promise<WidgetAppearanceView>, done: string): Promise<void> {
  if (logoBusy.value !== undefined) return;
  logoBusy.value = theme;
  logoErrors.value = { ...logoErrors.value, [theme]: undefined };
  try {
    current.value = await change(); // the draft stays: a logo is not one of its options
    pushToast({ kind: 'success', message: done });
  } catch (error) {
    logoErrors.value = { ...logoErrors.value, [theme]: t(problemMessageKey(problemCode(error), (key) => te(key))) };
  } finally {
    logoBusy.value = undefined;
  }
}

async function submit(): Promise<void> {
  if (saving.value || !dirty.value) return;
  attempted.value = true;
  const body = saveBodyOf(draft.value);
  if (!body.ok) {
    openLanguageOf(Object.keys(body.errors));
    return;
  }
  saving.value = true;
  refusal.value = undefined;
  try {
    const saved = await props.save(body.body);
    current.value = saved;
    draft.value = widgetDraftOf(saved);
    attempted.value = false;
    suggested.value = false;
    // A colour saved below its contrast is saved: its theme opens, unless the open one has a warning too, so the warning is in sight.
    const themes = warnedThemes(saved);
    if (themes.length > 0 && !themes.includes(colorTab.value)) colorTab.value = themes[0] ?? colorTab.value;
    pushToast({ kind: 'success', message: words('saved') });
  } catch (error) {
    refusal.value = widgetAppearanceRefusal(error);
    const refusedTheme = Object.keys(refusal.value.fields).find((key) => key.startsWith('colors.'))?.split('.')[1];
    if (refusedTheme === 'light' || refusedTheme === 'dark') colorTab.value = refusedTheme;
    openLanguageOf(Object.keys(refusal.value.fields));
  } finally {
    saving.value = false;
  }
}
/** Opens the language of the first text to fix, unless the open one has one too, so the problem is in sight. */
function openLanguageOf(keys: readonly string[]): void {
  const languages = keys.filter((key): key is PageTextKey => key.startsWith('texts.')).map((key) => textPathOf(key)[0]);
  if (languages.length > 0 && !languages.includes(language.value)) language.value = languages[0] ?? language.value;
}
const fixFirst = computed(() => Object.keys(invalid.value).length > 0);

/** A product that inherits the organization below its contrast: its «Widget» page, opened in that product, and its pairs in words. */
const productWidgetPage = (productId: string): string => `/product/widget?product=${encodeURIComponent(productId)}`;
const warnedPairs = (warnings: readonly { readonly theme: string; readonly pair: string }[]): string =>
  warnings.map((warning) => t('config.orgWidget.productWarnings.pair', { pair: t(`config.widget.colors.pair.${warning.pair}`), theme: t(`config.widget.colors.${warning.theme}`).toLowerCase() })).join('; ');
</script>

<template>
  <ConfigPageAction>
    <span
      v-if="dirty"
      class="wpanel__unsaved"
      role="status"
    >{{ t('config.widget.unsaved') }}</span>
    <UiButton
      :busy="saving"
      :disabled="!dirty"
      data-part="widget-save"
      @click="submit"
    >
      {{ t('config.widget.save') }}
    </UiButton>
  </ConfigPageAction>

  <div class="wpanel">
    <div class="wpanel__cards">
      <UiNotice
        v-if="refusal"
        tone="error"
        data-part="widget-refusal"
      >
        {{ t(problemMessageKey(refusal.code, (key) => te(key))) }}
      </UiNotice>
      <UiNotice
        v-else-if="fixFirst"
        tone="error"
        data-part="widget-fix-first"
      >
        {{ t('config.widget.fixFirst') }}
      </UiNotice>
      <UiNotice
        v-if="warned"
        tone="warning"
        data-part="widget-contrast-warnings"
      >
        {{ t(isBrand ? 'config.brand.warnings' : isPages ? 'config.publicPages.warnings' : 'config.widget.colors.warnings') }}
      </UiNotice>
      <UiNotice
        v-if="productWarnings.length > 0"
        tone="warning"
        data-part="product-warnings"
      >
        {{ t('config.orgWidget.productWarnings.text') }}
        <ul
          class="wpanel__warned"
          data-part="product-warnings-list"
        >
          <li
            v-for="warnedProduct in productWarnings"
            :key="warnedProduct.productId"
            data-part="product-warning"
          >
            <NuxtLink :to="productWidgetPage(warnedProduct.productId)">{{ warnedProduct.productName }}</NuxtLink><template v-if="warnedProduct.contrastWarnings.length > 0">: {{ warnedPairs(warnedProduct.contrastWarnings) }}</template>
          </li>
        </ul>
      </UiNotice>

      <PublicPageCards
        v-if="isPages"
        v-model:language="language"
        :level="level ?? 'product'"
        :draft="draft"
        :view="current"
        :invalid="invalid"
        :problems="refusal?.fields ?? {}"
        @set="setPage"
        @customize="customize"
        @inherit="inherit"
      />
      <template v-else-if="!isBrand">
        <div data-card="mode">
          <ConfigCard
            :title="t('config.widget.mode.title')"
            :purpose="t('config.widget.mode.purpose')"
            :state="modeState"
          >
            <WidgetOption
              :level="level ?? 'product'"
              option-key="variant"
              :label="t('config.widget.mode.variant')"
              :state="stateOf('variant')"
              :source="sourceOf('variant')"
              :value="t(`config.widget.mode.variantOption.${valueOf('variant')}.label`)"
              @customize="customize('variant')"
              @inherit="inherit('variant')"
            >
              <UiOptionCards
                name="widget-variant"
                :legend="t('config.widget.mode.variant')"
                :options="variantOptions"
                :model-value="valueOf('variant')"
                @update:model-value="(value) => set('variant', value)"
              >
                <template #preview="{ option }">
                  <span
                    class="wpanel__variant"
                    :data-variant="option.value"
                  >
                    <span /><span /><span />
                  </span>
                </template>
              </UiOptionCards>
            </WidgetOption>
            <WidgetOption
              :level="level ?? 'product'"
              option-key="theme"
              :label="t('config.widget.mode.theme')"
              :state="stateOf('theme')"
              :source="sourceOf('theme')"
              :value="t(`config.widget.mode.themeOption.${valueOf('theme')}`)"
              @customize="customize('theme')"
              @inherit="inherit('theme')"
            >
              <UiSelect
                :label="t('config.widget.mode.theme')"
                :options="themeOptions"
                :model-value="valueOf('theme')"
                @update:model-value="(value) => set('theme', value === 'dark' ? 'dark' : value === 'auto' ? 'auto' : 'light')"
              />
            </WidgetOption>
          </ConfigCard>
        </div>

        <div data-card="pieces">
          <ConfigCard
            :title="t('config.widget.pieces.title')"
            :purpose="t('config.widget.pieces.purpose')"
            :state="piecesState"
          >
            <WidgetOption
              :level="level ?? 'product'"
              option-key="font"
              :label="t('config.widget.shape.font')"
              :state="stateOf('font')"
              :source="sourceOf('font')"
              :value="t(`config.widget.shape.fontOption.${valueOf('font')}.label`)"
              @customize="customize('font')"
              @inherit="inherit('font')"
            >
              <UiOptionCards
                name="widget-font"
                :legend="t('config.widget.shape.font')"
                :options="fontOptions"
                :model-value="valueOf('font')"
                @update:model-value="(value) => set('font', value)"
              >
                <template #preview="{ option }">
                  <span
                    class="wpanel__font"
                    :data-font="option.value"
                  >{{ t('config.widget.shape.fontSample') }}</span>
                </template>
              </UiOptionCards>
            </WidgetOption>
            <div class="wpanel__grid">
              <WidgetOption
                :level="level ?? 'product'"
                v-for="key in SWITCHES"
                :key="key"
                :option-key="key"
                :label="t(`config.widget.brand.${key}.label`)"
                :state="stateOf(key)"
                :source="sourceOf(key)"
                :value="shown(valueOf(key))"
                @customize="customize(key)"
                @inherit="inherit(key)"
              >
                <UiSwitch
                  :label="t(`config.widget.brand.${key}.label`)"
                  :hint="t(`config.widget.brand.${key}.hint`)"
                  :model-value="valueOf(key)"
                  @update:model-value="(value) => set(key, value)"
                />
              </WidgetOption>
            </div>
          </ConfigCard>
        </div>

      </template>

      <div
        v-if="!isBrand"
        data-card="worn-brand"
      >
        <ConfigCard
          :title="words('worn.title')"
          :purpose="t(isPages ? 'config.publicPages.worn.purpose' : 'config.widget.worn.purpose', { brand: wornBrand })"
        >
          <div
            v-if="brandPage"
            class="cfg-card__foot"
          >
            <NuxtLink
              :to="brandPage"
              data-part="brand-link"
            >
              {{ t('config.widget.worn.link') }}
            </NuxtLink>
          </div>
        </ConfigCard>
      </div>

      <div data-card="brand">
        <ConfigCard
          :title="t('config.widget.brand.title')"
          :purpose="t(isBrand ? 'config.brand.logoPurpose' : isPages ? 'config.publicPages.logoPurpose' : 'config.widget.brand.purpose')"
          :state="brandState"
        >
          <div class="wpanel__grid">
            <WidgetLogoField
              v-for="theme in THEMES"
              :key="theme"
              :theme="theme"
              :label="t(`config.widget.brand.logo.${theme}`)"
              :url="logoSrc(theme)"
              :background="logoGround(theme)"
              :own="ownLogo(theme)"
              :source="inheritedLogoSource(current, theme)"
              :busy="logoBusy === theme"
              :error="logoErrors[theme]"
              :hint="theme === 'dark' && current.resolved.logo.dark === current.resolved.logo.light ? t('config.widget.brand.logo.darkFallback') : undefined"
              @upload="(file) => changeLogo(theme, () => uploadLogo(theme, file), t('config.widget.brand.logo.uploaded'))"
              @remove="changeLogo(theme, () => removeLogo(theme), t('config.widget.brand.logo.removed'))"
            />
          </div>
          <p class="wpanel__fact">
            {{ t(isPages ? 'config.publicPages.logoHint' : 'config.widget.brand.logoHint') }}
          </p>
        </ConfigCard>
      </div>

      <div data-card="colors">
        <ConfigCard
          :title="t('config.widget.colors.title')"
          :purpose="t(isBrand ? 'config.brand.colorsPurpose' : 'config.widget.colors.purpose')"
          :state="colorsState"
        >
          <UiTabs
            data-part="color-tabs"
            :model-value="colorTab"
            :label="t('config.widget.colors.themes')"
            :tabs="[{ id: 'light', label: t('config.widget.colors.light') }, { id: 'dark', label: t('config.widget.colors.dark') }]"
            @update:model-value="selectTab"
          />
          <div
            class="wpanel__grid"
            role="group"
            :aria-label="t(`config.widget.colors.${colorTab}`)"
          >
            <WidgetOption
              :level="level ?? 'product'"
              v-for="role in roles"
              :key="colorKey(role)"
              :option-key="colorKey(role)"
              :label="t(`config.widget.colors.role.${role}.label`)"
              :state="stateOf(colorKey(role))"
              :source="sourceOf(colorKey(role))"
              :value="valueOf(colorKey(role)) || t(`config.widget.colors.role.${role}.none`)"
              :swatch="valueOf(colorKey(role)) || undefined"
              @customize="customize(colorKey(role))"
              @inherit="inherit(colorKey(role))"
            >
              <template #problem>
                <p
                  v-if="colorError(colorKey(role))"
                  class="wpanel__error"
                >
                  {{ colorError(colorKey(role)) }}
                </p>
                <p
                  v-if="warningOf(colorKey(role), role)"
                  class="wpanel__warning"
                  data-part="contrast-warning"
                >
                  {{ warningOf(colorKey(role), role) }}
                </p>
                <div v-if="suggestionOf(colorKey(role), role)">
                  <UiButton
                    variant="secondary"
                    data-part="suggest"
                    @click="useSuggestion(colorKey(role), suggestionOf(colorKey(role), role) ?? '')"
                  >
                    {{ t('common.colorField.suggest', { value: suggestionOf(colorKey(role), role) }) }}
                  </UiButton>
                </div>
              </template>
              <UiColorField
                :label="t(`config.widget.colors.role.${role}.label`)"
                :hint="t(`config.widget.colors.role.${role}.hint`)"
                :model-value="valueOf(colorKey(role))"
                :error="colorError(colorKey(role))"
                :state="colorFieldState(colorKey(role), role)"
                :suggestion="suggestionOf(colorKey(role), role)"
                @update:model-value="(value) => onColorInput(colorKey(role), role, value)"
              >
                <template
                  v-if="colorState(colorKey(role), role) === 'pending'"
                  #state
                >
                  <span class="wpanel__pending">{{ t('config.widget.colors.pending') }}</span>
                </template>
              </UiColorField>
            </WidgetOption>
          </div>
          <p
            v-if="suggested"
            class="wpanel__fact"
            role="status"
            data-part="widget-recheck"
          >
            {{ t('config.widget.colors.recheck') }}
          </p>
          <div class="cfg-card__foot">
            <UiButton
              v-if="tabInherits"
              variant="quiet"
              data-part="colors-customize"
              :aria-label="t('config.widget.colors.customizeOf', { theme: t(`config.widget.colors.${colorTab}`).toLowerCase() })"
              @click="customizeTab"
            >
              {{ t('config.widget.colors.customize') }}
            </UiButton>
            <UiButton
              variant="quiet"
              data-part="colors-reset"
              :disabled="colorsState === undefined"
              @click="restorePalette"
            >
              {{ resetLabel }}
            </UiButton>
          </div>
        </ConfigCard>
      </div>

      <div data-card="shape">
        <ConfigCard
          :title="t('config.widget.shape.title')"
          :purpose="t('config.widget.shape.purpose')"
          :state="shapeState"
        >
          <WidgetOption
            :level="level ?? 'product'"
            option-key="radius"
            :label="t('config.widget.shape.radius')"
            :state="stateOf('radius')"
            :source="sourceOf('radius')"
            :value="t('config.widget.shape.radiusValue', { value: valueOf('radius') })"
            @customize="customize('radius')"
            @inherit="inherit('radius')"
          >
            <UiInput
              class="wpanel__radius"
              data-part="radius-field"
              type="number"
              :control-attrs="{ min: '0', max: '24', step: '1', inputmode: 'numeric' }"
              :label="t('config.widget.shape.radius')"
              :hint="t('config.widget.shape.radiusHint')"
              :error="radiusError"
              :model-value="valueOf('radius')"
              @update:model-value="(value) => set('radius', value)"
            />
          </WidgetOption>
        </ConfigCard>
      </div>

      <div
        v-if="isBrand"
        data-card="tasu"
      >
        <ConfigCard
          :title="t('config.brand.tasu.title')"
          :purpose="t(level === 'organization' ? 'config.orgBrand.tasuPurpose' : 'config.brand.tasu.purpose')"
          :state="tasuState"
        >
          <WidgetOption
            :level="level ?? 'product'"
            option-key="tasuCategory"
            :label="t('config.brand.tasu.categoryLabel')"
            :state="stateOf('tasuCategory')"
            :source="sourceOf('tasuCategory')"
            :value="t(`config.brand.tasu.category.${valueOf('tasuCategory')}.label`)"
            @customize="customize('tasuCategory')"
            @inherit="inherit('tasuCategory')"
          >
            <UiOptionCards
              name="brand-tasu-category"
              :legend="t('config.brand.tasu.categoryLabel')"
              :options="tasuOptions"
              :model-value="valueOf('tasuCategory')"
              @update:model-value="(value) => set('tasuCategory', value)"
            >
              <template #preview="{ option }">
                <span class="wpanel__tasu">
                  <UiTasu
                    v-for="pose in TASU_SHOWN"
                    :key="pose"
                    :pose="pose"
                    :category="option.value"
                    height="4.5rem"
                  />
                </span>
              </template>
            </UiOptionCards>
          </WidgetOption>
        </ConfigCard>
      </div>
    </div>

    <aside class="wpanel__preview">
      <ConfigCard
        :title="t('config.widget.preview.title')"
        :purpose="words('preview.purpose')"
      >
        <div data-part="widget-preview">
          <BrandPreview
            v-if="isBrand"
            v-model:surface="surface"
            v-model:widget-view="widgetView"
            :appearance="preview"
            :theme="colorTab"
            :logo-url="logoSrc(colorTab)"
            :product-name="productName"
          />
          <PublicPagesPreview
            v-else-if="isPages"
            :appearance="pages"
            :theme="colorTab"
            :language="language"
            :logo-url="logoSrc(colorTab)"
            :product-name="productName"
          />
          <WidgetPreview
            v-else
            :appearance="preview"
            :theme="colorTab"
            :logo-url="logoSrc(colorTab)"
            :product-name="productName"
          />
        </div>
      </ConfigCard>
    </aside>
  </div>
</template>

<style scoped>
.wpanel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;
}

.wpanel__preview {
  min-width: 0;
}

.wpanel__cards {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

/* Options side by side, wrapping: a flex row keeps its smallest width at one option's, so a phone gets one column. */
.wpanel__grid {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4) var(--space-5);
}

.wpanel__grid > * {
  flex: 1 1 16rem;
  min-width: 0;
}

.wpanel__fact,
.wpanel__pending {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.wpanel__unsaved {
  align-self: center;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.wpanel__error {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

/* A colour below its recommended contrast (ADR-0119): the warning ground and edge, never the red of a refusal; the words say it. */
.wpanel__warning {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.wpanel__font {
  display: block;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-lg);
  font-weight: 700;
}

.wpanel__font[data-font='brand'] {
  font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
}

/* A sketch of each variant: three message cards in a column, or bubbles to either side. */
.wpanel__variant {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
}

.wpanel__variant span {
  height: 0.75rem;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.wpanel__variant[data-variant='chat'] span {
  width: 60%;
  border-radius: 999px;
}

.wpanel__variant[data-variant='chat'] span:nth-child(odd) {
  align-self: flex-end;
  background: var(--color-action-text);
  border-color: var(--color-action-text);
}

/* The pictures of a category side by side, over the same ground as the card of the widget they show in. */
.wpanel__tasu {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
  padding: var(--space-3);
  background: var(--color-surface);
}

/* A radius is two digits at most: its field is as wide as a short number, not the card. The label and hint above keep the card's width. */
.wpanel__radius :deep(.field__control) {
  max-width: 8rem;
}

/* The products that inherit the organization below their contrast, one per line under the warning. */
.wpanel__warned {
  display: grid;
  gap: var(--space-1);
  margin-block-start: var(--space-2);
  padding-inline-start: var(--space-5);
  list-style: disc;
}

/* On a wide screen the preview stays beside the cards, sticky, so every change shows while the admin scrolls. */
@media (min-width: 75rem) {
  .wpanel {
    grid-template-columns: minmax(0, 1fr) minmax(20rem, 24rem);
  }

  .wpanel__preview {
    position: sticky;
    top: calc(var(--pinned-row, 0px) + var(--space-4)); /* under the pinned row of the section */
  }
}
</style>
