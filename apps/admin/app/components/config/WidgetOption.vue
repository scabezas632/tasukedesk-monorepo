<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue';
import type { WidgetInheritSource } from '../../utils/widget-appearance';
import UiButton from '../ui/UiButton.vue';

/**
 * One option of the product «Widget» page and its inheritance (ADR-0107 §22). Inherited, it is one quiet line under its label: the value, where it comes from
 * («Heredado de la organización» or «Valor de Tasuke») and a quiet «Personalizar» named after the option; the `problem` slot says a refusal of the API about it
 * there too. Customized, it shows the control of the caller (the default slot) and a quiet «Volver a heredar». The focus follows the change, to the control or
 * back to «Personalizar». `anyBrand` is of who reads only the value, and not which level sets it. On the organization's page (`level="organization"`) an option its brand does not set has nothing above it, so its way back reads «Usar el valor de Tasuke».
 */
const props = withDefaults(
  defineProps<{ optionKey: string; label: string; state: 'inherited' | 'custom'; source: WidgetInheritSource | 'anyBrand'; value: string; swatch?: string; level?: 'product' | 'organization' }>(),
  { swatch: undefined, level: 'product' },
);
const emit = defineEmits<{ customize: []; inherit: [] }>();
const { t } = useI18n();
const root = useTemplateRef<HTMLElement>('root');
const toDefault = computed(() => props.level === 'organization' && props.source === 'default');

async function change(event: 'customize' | 'inherit'): Promise<void> {
  if (event === 'customize') emit('customize');
  else emit('inherit');
  await nextTick();
  const target = props.state === 'custom' ? 'input:not([type="color"], [type="file"]), select, textarea, [role="switch"]' : '[data-part="customize"]';
  root.value?.querySelector<HTMLElement>(target)?.focus();
}
</script>

<template>
  <div
    ref="root"
    class="wopt"
    :data-option="optionKey"
    :data-state="state"
  >
    <template v-if="state === 'inherited'">
      <p class="wopt__label">
        {{ label }}
      </p>
      <div class="wopt__line">
        <span
          v-if="swatch"
          class="wopt__swatch"
          :style="{ background: swatch }"
          aria-hidden="true"
        />
        <span
          class="wopt__value"
          data-part="inherited-line"
        ><span
          class="wopt__text"
          :class="{ 'wopt__text--code': swatch }"
          data-part="inherited-value"
        >{{ value }}</span> <span
          class="wopt__source"
          data-part="inherit-source"
        >· {{ t(`config.widget.inherit.${source}`) }}</span></span>
        <UiButton
          variant="quiet"
          class="wopt__action"
          data-part="customize"
          :aria-label="t('config.widget.inherit.customizeOf', { label })"
          @click="change('customize')"
        >
          {{ t('config.widget.inherit.customize') }}
        </UiButton>
      </div>
      <slot name="problem" />
    </template>
    <template v-else>
      <slot />
      <div>
        <UiButton
          variant="quiet"
          class="wopt__action"
          data-part="inherit"
          :aria-label="t(toDefault ? 'config.widget.inherit.useDefaultOf' : 'config.widget.inherit.resetOf', { label })"
          @click="change('inherit')"
        >
          {{ t(toDefault ? 'config.widget.inherit.useDefault' : 'config.widget.inherit.reset') }}
        </UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wopt {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-width: 0;
}

.wopt[data-state='custom'] {
  gap: var(--space-2);
}

.wopt__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The inherited value and its source on one line, the quiet action at its end; on a narrow column the action wraps under the value. */
.wopt__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-2);
  min-width: 0;
}

.wopt__value {
  min-width: 0;
  overflow-wrap: anywhere;
}

.wopt__swatch {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.wopt__text--code {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.wopt__source {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* The quiet button as a link: the 44 px target stays, the padding shrinks so it sits with the text, and the pointer underlines it instead of a wash. */
.wopt .wopt__action {
  margin-inline-start: calc(var(--space-2) * -1);
  padding-inline: var(--space-2);
}

.wopt .wopt__action:hover:not(:disabled) {
  background: transparent;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
</style>
