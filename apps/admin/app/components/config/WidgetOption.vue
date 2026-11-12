<script setup lang="ts">
import { nextTick, useTemplateRef } from 'vue';
import UiButton from '../ui/UiButton.vue';

/**
 * One option of the product «Widget» page and its inheritance (ADR-0107 §22). Inherited, it shows its value read-only, where the value comes from («Heredado de la
 * organización» or «Valor de Tasuke») and «Personalizar»; the `problem` slot says a refusal of the API about it there too. Customized, it shows the control of the
 * caller (the default slot) and «Volver a heredar». The focus follows the change, to the control or back to «Personalizar».
 */
const props = withDefaults(defineProps<{ optionKey: string; label: string; state: 'inherited' | 'custom'; source: 'organization' | 'default'; value: string; swatch?: string }>(), { swatch: undefined });
const emit = defineEmits<{ customize: []; inherit: [] }>();
const { t } = useI18n();
const root = useTemplateRef<HTMLElement>('root');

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
      <p class="wopt__value">
        <span
          v-if="swatch"
          class="wopt__swatch"
          :style="{ background: swatch }"
          aria-hidden="true"
        />
        <span
          class="wopt__text"
          :class="{ 'wopt__text--code': swatch }"
          data-part="inherited-value"
        >{{ value }}</span>
        <span
          class="wopt__source"
          data-part="inherit-source"
        >· {{ t(`config.widget.inherit.${source}`) }}</span>
      </p>
      <slot name="problem" />
      <div>
        <UiButton
          variant="secondary"
          data-part="customize"
          :aria-label="t('config.widget.inherit.customizeOf', { label })"
          @click="change('customize')"
        >
          {{ t('config.widget.inherit.customize') }}
        </UiButton>
      </div>
    </template>
    <template v-else>
      <slot />
      <div>
        <UiButton
          variant="quiet"
          data-part="inherit"
          :aria-label="t('config.widget.inherit.resetOf', { label })"
          @click="change('inherit')"
        >
          {{ t('config.widget.inherit.reset') }}
        </UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wopt {
  display: grid;
  gap: var(--space-2);
  align-content: start;
  min-width: 0;
}

.wopt__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.wopt__value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.wopt__swatch {
  width: 1.5rem;
  height: 1.5rem;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.wopt__text--code {
  font-family: var(--font-mono);
}

.wopt__source {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
