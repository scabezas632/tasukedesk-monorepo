<script setup lang="ts">
import { computed, useId } from 'vue';
import type { SystemContext } from '@tasuke/sdk';
import type { ContextValueRow } from '../../utils/ticket-custom-fields';

/**
 * ADR-0118 §8, §10: what the widget knew when the ticket opened (the page it was opened from and the customer's technical data), read-only and for agents. A ticket without it (e-mail,
 * imported, older than the widget sending it) shows nothing. Only an `http:` or `https:` address becomes a link (the API keeps nothing else; this is defense in depth); it is shown without
 * its scheme. A fact that is missing has no row. The product's context values (ADR-0118 §8, its CONTEXT fields) come after the page, each by its field and with how it
 * arrived: «Firmado por el producto» (the customer's token) or «Informado por la página» (unsigned, diagnosis only). Never edited, here or in «Campos».
 */
const props = withDefaults(defineProps<{ context: SystemContext | null | undefined; productValues?: readonly ContextValueRow[] }>(), { productValues: () => [] });
const { t } = useI18n();
const headingId = useId();

const source = computed(() => {
  const page = props.context?.sourcePage;
  if (!page) return undefined;
  const linkable = /^https?:\/\//i.test(page.url);
  return { url: page.url, title: page.title, linkable, text: linkable ? page.url.replace(/^https?:\/\//i, '') : page.url };
});

const rows = computed(() => {
  const context = props.context;
  if (!context) return [];
  const browser = [context.browser, context.os].filter((part): part is string => Boolean(part)).join(' · ');
  const viewport = context.viewport ? `${context.viewport.width} × ${context.viewport.height}` : '';
  return [
    { key: 'browser', label: t('tickets.detail.systemContext.browser'), value: browser },
    { key: 'viewport', label: t('tickets.detail.systemContext.viewport'), value: viewport },
    { key: 'language', label: t('tickets.detail.systemContext.language'), value: context.language ?? '' },
    { key: 'widgetVersion', label: t('tickets.detail.systemContext.widgetVersion'), value: context.widgetVersion ?? '' },
  ].filter((row) => row.value !== '');
});
</script>

<template>
  <section
    v-if="source || rows.length > 0 || productValues.length > 0"
    class="context"
    data-part="system-context"
    :aria-labelledby="headingId"
  >
    <div class="context__head">
      <h3
        :id="headingId"
        class="context__title"
      >
        {{ t('tickets.detail.systemContext.title') }}
      </h3>
      <span class="context__note">{{ t('tickets.detail.systemContext.note') }}</span>
    </div>
    <div
      v-if="source"
      class="context__source"
      data-part="source-page"
    >
      <span class="context__label">{{ t('tickets.detail.systemContext.source') }}</span>
      <span
        v-if="source.title"
        class="context__source-title"
        data-part="source-title"
      >{{ source.title }}</span>
      <a
        v-if="source.linkable"
        class="context__url"
        :href="source.url"
        target="_blank"
        rel="noopener noreferrer"
      >{{ source.text }}</a>
      <span
        v-else
        class="context__url"
      >{{ source.text }}</span>
      <span class="context__hint">{{ t('tickets.detail.systemContext.sourceHint') }}</span>
    </div>
    <dl
      v-if="productValues.length > 0"
      class="context__facts"
      data-part="product-context"
    >
      <template
        v-for="value in productValues"
        :key="value.fieldId"
      >
        <dt class="context__label">
          {{ value.label }}
        </dt>
        <dd
          class="context__value context__product"
          data-part="product-context-value"
          :data-key="value.key"
        >
          <span>{{ value.text }}</span>
          <span
            class="context__hint"
            data-part="context-trust"
          >{{ t(`tickets.detail.systemContext.trust.${value.trust}`) }}</span>
        </dd>
      </template>
    </dl>
    <dl
      v-if="rows.length > 0"
      class="context__facts"
    >
      <template
        v-for="row in rows"
        :key="row.key"
      >
        <dt class="context__label">
          {{ row.label }}
        </dt>
        <dd class="context__value">
          {{ row.value }}
        </dd>
      </template>
    </dl>
  </section>
</template>

<style scoped>
.context {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--color-line);
}

.context__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.context__title {
  margin: 0;
  font-size: var(--text-md);
}

.context__note,
.context__hint {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
  font-weight: 400;
}

.context__source {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.context__label {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.context__source-title {
  font-weight: 600;
  overflow-wrap: anywhere;
}

/* The address as typed: monospace, and a long one breaks anywhere rather than widening the panel. */
.context__url {
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

a.context__url {
  color: var(--color-action-text);
}

.context__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  margin: 0;
}

.context__value {
  margin: 0;
  overflow-wrap: anywhere;
}

/* A product value, then how it arrived, muted, on its own line. */
.context__product {
  display: grid;
}
</style>
