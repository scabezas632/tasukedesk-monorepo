<script setup lang="ts">
import { FIELD_RULES, FIELD_TYPES } from '../../utils/custom-fields';

/**
 * ADR-0118 §9: «Qué significa cada regla y cada tipo de campo», a disclosure that defines the rules (oculto, opcional, obligatorio), where a rule comes from (propia,
 * heredada, por defecto), a condition, who fills the fields and each type, in words and never with an internal value. Closed until asked for.
 */
const { t } = useI18n();
const SOURCES = ['own', 'inherited', 'default', 'condition', 'fill'] as const;
</script>

<template>
  <details
    class="help"
    data-part="rules-help"
  >
    <summary class="help__summary">
      {{ t('config.formFields.glossary.summary') }}
    </summary>
    <div class="help__body">
      <dl class="help__list">
        <template
          v-for="rule in FIELD_RULES"
          :key="rule"
        >
          <dt>{{ t(`config.formFields.rules.${rule}.name`) }}</dt>
          <dd>{{ t(`config.formFields.rules.${rule}.sentence`) }}</dd>
        </template>
        <template
          v-for="source in SOURCES"
          :key="source"
        >
          <dt>{{ t(`config.formFields.glossary.${source}.term`) }}</dt>
          <dd>{{ t(`config.formFields.glossary.${source}.text`) }}</dd>
        </template>
      </dl>
      <dl class="help__list">
        <template
          v-for="type in FIELD_TYPES"
          :key="type"
        >
          <dt>{{ t(`config.formFields.types.${type}.name`) }}</dt>
          <dd>{{ t(`config.formFields.types.${type}.sentence`) }}</dd>
        </template>
      </dl>
    </div>
  </details>
</template>

<style scoped>
.help {
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
}

.help__summary {
  min-height: var(--tap);
  display: flex;
  align-items: center;
  font-weight: 600;
  color: var(--color-action-text);
  cursor: pointer;
}

.help__body {
  display: grid;
  gap: var(--space-3);
  padding-block: var(--space-2);
}

.help__list {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: 0;
  font-size: var(--text-sm);
}

.help__list dt {
  font-weight: 700;
}

.help__list dd {
  margin: 0;
}

@media (max-width: 47.99rem) {
  .help__list {
    grid-template-columns: minmax(0, 1fr);
  }

  .help__list dd {
    margin-block-end: var(--space-2);
  }
}
</style>
