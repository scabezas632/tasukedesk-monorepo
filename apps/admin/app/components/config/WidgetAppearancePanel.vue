<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { WidgetAppearanceOptions } from '@tasuke/sdk';
import { WIDGET_COLOR_ROLES } from '@tasuke/sdk';
import type { WidgetColorRole, WidgetPalette } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import {
  WIDGET_COLOR_KEYS,
  customizeOption,
  customizePalette,
  draftErrors,
  widgetDraftOf,
  inheritOption,
  inheritedSource,
  isDraftDirty,
  optionState,
  optionValue,
  resolvedPreview,
  saveBodyOf,
  setOption,
  widgetAppearanceRefusal,
} from '../../utils/widget-appearance';
import type { WidgetAppearanceDraft, WidgetAppearanceRefusal, WidgetAppearanceView, WidgetColorKey, WidgetDraftValue, WidgetFieldProblem, WidgetOptionKey } from '../../utils/widget-appearance';
import UiButton from '../ui/UiButton.vue';
import UiColorField from '../ui/UiColorField.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import UiTabs from '../ui/UiTabs.vue';
import ConfigCard from './ConfigCard.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import WidgetLogoField from './WidgetLogoField.vue';
import WidgetOption from './WidgetOption.vue';
import WidgetPreview from './WidgetPreview.vue';

type Theme = WidgetPalette;
/** The contrast line of a colour field (`UiColorField`'s `state`). */
interface ContrastLine {
  readonly kind: 'pass' | 'fail';
  readonly text: string;
}
/**
 * ADR-0107 §17, §20–§22, the product «Widget» page and the organization's «Apariencia del widget»: one level's own options as a draft over what it inherits,
 * four summary cards, the live preview and «Guardar cambios» in the page header. The draft lives here (`utils/widget-appearance.ts`); the page passes the calls
 * to the BFF, each answering the new view (the organization's read through `organizationWidgetView`, with nothing above it but the Tasuke defaults). A logo goes
 * at once and keeps the draft; a save replaces the level's options and the API checks the contrast of every resolved pair, so its refusals land beside their
 * colours, and a change of the organization that would break a product that inherits it lists those products. The rules stay the API's: nothing here judges a
 * contrast.
 */
const props = defineProps<{
  /** Whose appearance this is (a product, or the organization): a view of another one replaces the draft instead of merging into it. */
  subject: string;
  /** The name the preview shows: the product's, or a generic one on the organization's page. */
  productName: string;
  view: WidgetAppearanceView;
  logoUrl: (theme: Theme, ref: string) => string;
  save: (body: WidgetAppearanceOptions) => Promise<WidgetAppearanceView>;
  /** The change of a logo; a level without logos of its own (a product group, ADR-0116 §5) leaves both out and shows the ones it inherits. */
  uploadLogo?: (theme: Theme, file: File) => Promise<WidgetAppearanceView>;
  removeLogo?: (theme: Theme) => Promise<WidgetAppearanceView>;
  /** Whose options these are: the organization's have nothing above them but the Tasuke defaults, which their way back says. */
  level?: 'product' | 'organization';
}>();
const { t, te, locale } = useI18n();

const current = ref(props.view);
const draft = ref<WidgetAppearanceDraft>(widgetDraftOf(props.view));
const colorTab = ref<Theme>('light');
const saving = ref(false);
const attempted = ref(false);
const refusal = ref<WidgetAppearanceRefusal>();
const suggested = ref(false);
const logoBusy = ref<Theme>();
const logoErrors = ref<Partial<Record<Theme, string>>>({});

const preview = computed(() => resolvedPreview(draft.value, current.value));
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

function forget(key: WidgetOptionKey): void {
  if (refusal.value?.fields[key] === undefined) return;
  const fields = { ...refusal.value.fields };
  delete fields[key];
  refusal.value = { ...refusal.value, fields };
}
function set<K extends WidgetOptionKey>(key: K, value: WidgetDraftValue<K>): void {
  draft.value = setOption(draft.value, key, value);
  forget(key);
}
const customize = (key: WidgetOptionKey): void => {
  draft.value = customizeOption(draft.value, key, current.value);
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
/** «Personalizar colores»: every colour of the open tab becomes the product's own, at the value the preview shows. Offered while one of them still inherits. */
const tabInherits = computed(() => WIDGET_COLOR_ROLES.some((role) => stateOf(colorKey(role)) === 'inherited'));
function customizeTab(): void {
  draft.value = customizePalette(draft.value, colorTab.value, current.value);
}

/**
 * «Configurado» while the card holds an option of the product's own; a card that inherits everything has no tag. (The words «Personalizada» / «Heredada» need
 * `ConfigCard` to pass a `label` to its tag, a change of a shared component left to its own task.)
 */
const cardState = (keys: readonly WidgetOptionKey[], extra = false): 'configured' | undefined => (extra || keys.some((key) => stateOf(key) === 'custom') ? 'configured' : undefined);
const ownLogo = (theme: Theme): boolean => current.value.options.logo?.[theme] !== undefined;
const brandState = computed(() => cardState(['tasu', 'seal'], ownLogo('light') || ownLogo('dark')));
const colorsState = computed(() => cardState(WIDGET_COLOR_KEYS));
const shapeState = computed(() => cardState(['radius', 'font']));
const modeState = computed(() => cardState(['variant', 'theme']));

// The colours of the open tab.
const colorKey = (role: WidgetColorRole): WidgetColorKey => `colors.${colorTab.value}.${role}`;
const selectTab = (id: string): void => {
  colorTab.value = id === 'dark' ? 'dark' : 'light';
};
const ratio = (value: number): string => new Intl.NumberFormat(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
function colorError(key: WidgetColorKey): string | undefined {
  const problem = problemOf(key);
  if (problem?.kind === 'contrast') return t('config.widget.colors.refused', { pairs: problem.violations.map((violation) => t(`config.widget.colors.pair.${violation.pair}`)).join(', ') });
  if (problem?.kind === 'invalid' || invalid.value[key] !== undefined) return t('common.colorField.invalid');
  return undefined;
}
/** The contrast line: the API's figure for a refused pair, a check for a colour as saved (it passed when saved), and «Se comprueba al guardar» for a new one. */
function colorState(key: WidgetColorKey, role: WidgetColorRole): ContrastLine | 'pending' {
  const problem = problemOf(key);
  const first = problem?.kind === 'contrast' ? problem.violations[0] : undefined;
  if (first !== undefined) return { kind: 'fail', text: t('config.widget.colors.fail', { ratio: ratio(first.ratio), required: ratio(first.required) }) };
  return preview.value.colors[colorTab.value][role] === current.value.resolved.colors[colorTab.value][role] ? { kind: 'pass', text: t('config.widget.colors.pass') } : 'pending';
}
const suggestionOf = (key: WidgetColorKey): string | undefined => {
  const problem = problemOf(key);
  return problem?.kind === 'contrast' ? problem.suggestion : undefined;
};
const failText = (key: WidgetColorKey, role: WidgetColorRole): string => {
  const state = colorState(key, role);
  return state !== 'pending' && state.kind === 'fail' ? state.text : '';
};
const colorFieldState = (key: WidgetColorKey, role: WidgetColorRole): ContrastLine | undefined => {
  const state = colorState(key, role);
  return state === 'pending' ? undefined : state;
};
const onColorInput = (key: WidgetColorKey, value: string): void => (suggestionOf(key) === value ? useSuggestion(key, value) : set(key, value));
const THEMES = ['light', 'dark'] as const;
const SWITCHES = ['tasu', 'seal'] as const;

const radiusError = computed(() => (invalid.value.radius !== undefined || problemOf('radius') !== undefined ? t('config.widget.shape.radiusInvalid') : undefined));
const fontOptions = computed(() => (['brand', 'host'] as const).map((value) => ({ value, label: t(`config.widget.shape.fontOption.${value}.label`), hint: t(`config.widget.shape.fontOption.${value}.hint`) })));
const variantOptions = computed(() => (['case', 'chat'] as const).map((value) => ({ value, label: t(`config.widget.mode.variantOption.${value}.label`), hint: t(`config.widget.mode.variantOption.${value}.hint`) })));
const themeOptions = computed(() => (['light', 'dark', 'auto'] as const).map((value) => ({ value, label: t(`config.widget.mode.themeOption.${value}`) })));
const shown = (value: boolean): string => t(value ? 'config.widget.brand.shown' : 'config.widget.brand.hidden');

// The logo the widget shows in a theme, through the BFF: a missing dark one is the light one (§21), which only the light route serves.
function logoSrc(theme: Theme): string | null {
  const ref = current.value.resolved.logo[theme];
  if (ref === null) return null;
  const ownTheme = theme === 'light' || current.value.options.logo?.dark !== undefined || current.value.organization.logo?.dark !== undefined ? theme : 'light';
  return props.logoUrl(ownTheme, ref);
}
const inheritsLogo = (theme: Theme): boolean => !ownLogo(theme) && current.value.organization.logo?.[theme] !== undefined;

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
function upload(theme: Theme, file: File): void {
  const call = props.uploadLogo;
  if (call !== undefined) void changeLogo(theme, () => call(theme, file), t('config.widget.brand.logo.uploaded'));
}
function remove(theme: Theme): void {
  const call = props.removeLogo;
  if (call !== undefined) void changeLogo(theme, () => call(theme), t('config.widget.brand.logo.removed'));
}

async function submit(): Promise<void> {
  if (saving.value || !dirty.value) return;
  attempted.value = true;
  const body = saveBodyOf(draft.value);
  if (!body.ok) return;
  saving.value = true;
  refusal.value = undefined;
  try {
    const saved = await props.save(body.body);
    current.value = saved;
    draft.value = widgetDraftOf(saved);
    attempted.value = false;
    suggested.value = false;
    pushToast({ kind: 'success', message: t('config.widget.saved') });
  } catch (error) {
    refusal.value = widgetAppearanceRefusal(error);
    const refusedTheme = Object.keys(refusal.value.fields).find((key) => key.startsWith('colors.'))?.split('.')[1];
    if (refusedTheme === 'light' || refusedTheme === 'dark') colorTab.value = refusedTheme;
  } finally {
    saving.value = false;
  }
}
const fixFirst = computed(() => Object.keys(invalid.value).length > 0);

/** A product the organization's change would break: its «Widget» page, opened in that product, and its failing pairs in words. */
const productWidgetPage = (productId: string): string => `/product/widget?product=${encodeURIComponent(productId)}`;
const brokenPairs = (violations: readonly { readonly theme: string; readonly pair: string }[]): string =>
  violations.map((violation) => t('config.orgWidget.breaks.pair', { pair: t(`config.widget.colors.pair.${violation.pair}`), theme: t(`config.widget.colors.${violation.theme}`).toLowerCase() })).join('; ');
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
        <ul
          v-if="refusal.products?.length"
          class="wpanel__broken"
          data-part="broken-products"
        >
          <li
            v-for="broken in refusal.products"
            :key="broken.productId"
            data-part="broken-product"
          >
            <NuxtLink :to="productWidgetPage(broken.productId)">{{ broken.productName }}</NuxtLink><template v-if="broken.violations.length > 0">: {{ brokenPairs(broken.violations) }}</template>
          </li>
        </ul>
      </UiNotice>
      <UiNotice
        v-else-if="fixFirst"
        tone="error"
        data-part="widget-fix-first"
      >
        {{ t('config.widget.fixFirst') }}
      </UiNotice>

      <div data-card="brand">
        <ConfigCard
          :title="t('config.widget.brand.title')"
          :purpose="t('config.widget.brand.purpose')"
          :state="brandState"
        >
          <div
            v-if="uploadLogo !== undefined && removeLogo !== undefined"
            class="wpanel__grid"
          >
            <WidgetLogoField
              v-for="theme in THEMES"
              :key="theme"
              :theme="theme"
              :label="t(`config.widget.brand.logo.${theme}`)"
              :url="logoSrc(theme)"
              :background="preview.colors[theme].headerBackground"
              :own="ownLogo(theme)"
              :inherited="inheritsLogo(theme)"
              :busy="logoBusy === theme"
              :error="logoErrors[theme]"
              :hint="theme === 'dark' && current.resolved.logo.dark === current.resolved.logo.light ? t('config.widget.brand.logo.darkFallback') : undefined"
              @upload="(file) => upload(theme, file)"
              @remove="remove(theme)"
            />
          </div>
          <p
            v-if="uploadLogo !== undefined && removeLogo !== undefined"
            class="wpanel__fact"
          >
            {{ t('config.widget.brand.logoHint') }}
          </p>
          <p
            v-else
            class="wpanel__fact"
            data-part="logos-inherited"
          >
            {{ t('config.widget.brand.logoInherited') }}
          </p>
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

      <div data-card="colors">
        <ConfigCard
          :title="t('config.widget.colors.title')"
          :purpose="t('config.widget.colors.purpose')"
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
              v-for="role in WIDGET_COLOR_ROLES"
              :key="colorKey(role)"
              :option-key="colorKey(role)"
              :label="t(`config.widget.colors.role.${role}.label`)"
              :state="stateOf(colorKey(role))"
              :source="sourceOf(colorKey(role))"
              :value="valueOf(colorKey(role))"
              :swatch="valueOf(colorKey(role))"
              @customize="customize(colorKey(role))"
              @inherit="inherit(colorKey(role))"
            >
              <template #problem>
                <p
                  v-if="colorError(colorKey(role))"
                  class="wpanel__error"
                >
                  {{ colorError(colorKey(role)) }} {{ failText(colorKey(role), role) }}
                </p>
                <div v-if="suggestionOf(colorKey(role))">
                  <UiButton
                    variant="secondary"
                    data-part="suggest"
                    @click="useSuggestion(colorKey(role), suggestionOf(colorKey(role)) ?? '')"
                  >
                    {{ t('common.colorField.suggest', { value: suggestionOf(colorKey(role)) }) }}
                  </UiButton>
                </div>
              </template>
              <UiColorField
                :label="t(`config.widget.colors.role.${role}.label`)"
                :hint="t(`config.widget.colors.role.${role}.hint`)"
                :model-value="valueOf(colorKey(role))"
                :error="colorError(colorKey(role))"
                :state="colorFieldState(colorKey(role), role)"
                :suggestion="suggestionOf(colorKey(role))"
                @update:model-value="(value) => onColorInput(colorKey(role), value)"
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
              {{ t('config.widget.colors.reset') }}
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
        </ConfigCard>
      </div>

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
    </div>

    <aside class="wpanel__preview">
      <ConfigCard
        :title="t('config.widget.preview.title')"
        :purpose="t('config.widget.preview.purpose')"
      >
        <div data-part="widget-preview">
          <WidgetPreview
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

/* A radius is two digits at most: its field is as wide as a short number, not the card. The label and hint above keep the card's width. */
.wpanel__radius :deep(.field__control) {
  max-width: 8rem;
}

/* The products a change of the organization would break, one per line under the refusal. */
.wpanel__broken {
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
    top: var(--space-4);
  }
}
</style>
