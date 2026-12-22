<script setup lang="ts">
import { useTemplateRef } from 'vue';
import type { WidgetInheritSource } from '../../utils/widget-appearance';
import UiButton from '../ui/UiButton.vue';

/**
 * The logo of one theme on the product «Widget» page (ADR-0107 §21, §22): the one the widget shows, on the header's real background, through the BFF image route;
 * where it comes from when the product has none of its own; «Subir logotipo» or «Reemplazar» and, for the product's own, «Quitar» (then it inherits again). A file
 * goes to the page at once (logos are not part of the draft); a refusal is said under the logo. The API judges the type by content, the size and the dimensions.
 */
const props = withDefaults(defineProps<{ theme: 'light' | 'dark'; label: string; url: string | null; background: string; own: boolean; source?: WidgetInheritSource; busy?: boolean; error?: string; hint?: string }>(), {
  source: undefined,
  busy: false,
  error: undefined,
  hint: undefined,
});
const emit = defineEmits<{ upload: [file: File]; remove: [] }>();
const { t } = useI18n();
const input = useTemplateRef<HTMLInputElement>('input');

function picked(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (file !== undefined) emit('upload', file);
  target.value = '';
}
</script>

<template>
  <div
    class="wlogo"
    :data-logo="theme"
  >
    <p class="wlogo__label">
      {{ label }}
    </p>
    <div
      class="wlogo__stage"
      :style="{ background: props.background }"
    >
      <img
        v-if="url"
        :src="url"
        :alt="t('config.widget.brand.logo.alt', { label })"
        class="wlogo__image"
      >
      <span
        v-else
        class="wlogo__none"
      >{{ t('config.widget.brand.logo.none') }}</span>
    </div>
    <p
      v-if="!own && source"
      class="wlogo__fact"
      data-part="logo-source"
    >
      {{ t(`config.widget.inherit.${source}`) }}
    </p>
    <p
      v-if="hint"
      class="wlogo__fact"
    >
      {{ hint }}
    </p>
    <div class="wlogo__actions">
      <input
        ref="input"
        class="sr-only"
        type="file"
        accept="image/png,image/webp,image/jpeg"
        tabindex="-1"
        aria-hidden="true"
        @change="picked"
      >
      <UiButton
        variant="secondary"
        :busy="busy"
        :data-part="own ? 'logo-replace' : 'logo-upload'"
        :aria-label="t(own ? 'config.widget.brand.logo.replaceOf' : 'config.widget.brand.logo.uploadOf', { label })"
        @click="input?.click()"
      >
        {{ t(own ? 'config.widget.brand.logo.replace' : 'config.widget.brand.logo.upload') }}
      </UiButton>
      <UiButton
        v-if="own"
        variant="quiet"
        :disabled="busy"
        data-part="logo-remove"
        :aria-label="t('config.widget.brand.logo.removeOf', { label })"
        @click="emit('remove')"
      >
        {{ t('config.widget.brand.logo.remove') }}
      </UiButton>
    </div>
    <p
      v-if="error"
      class="wlogo__error"
      role="alert"
      data-part="logo-error"
    >
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.wlogo {
  display: grid;
  gap: var(--space-2);
  align-content: start;
  min-width: 0;
}

.wlogo__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The header of the widget in miniature: the logo at its real size, at most 32 px high and 160 px wide, never cropped nor stretched. */
.wlogo__stage {
  display: flex;
  align-items: center;
  min-height: 3.5rem;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.wlogo__image {
  display: block;
  max-width: 160px;
  max-height: 32px;
  object-fit: contain;
}

.wlogo__none {
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface);
  border-radius: var(--radius-sm);
}

.wlogo__fact {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.wlogo__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.wlogo__error {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}
</style>
