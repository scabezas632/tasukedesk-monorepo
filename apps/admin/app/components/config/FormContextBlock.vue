<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CustomField, CustomFieldCatalog } from '@tasuke/sdk';
import { contextFields } from '../../utils/custom-fields';
import { contextExamples } from '../../utils/form-context';
import { isUnifyingField } from '../../utils/organization-field-unification';
import { isAdopted } from '../../utils/organization-fields';
import UiButton from '../ui/UiButton.vue';
import OrganizationFieldBadge from './OrganizationFieldBadge.vue';

/**
 * ADR-0118 §9: «Contexto» on the «Formulario» page, the CONTEXT fields apart from the form: each by its name, its key and where its value comes from (the page,
 * unsigned, or the customer's signed token), said in words, with «Editar» and «Archivar». Under them, the code the product uses to send what it knows, with its own
 * keys and sample values: page context, token context, the options of a list of site options and a value chosen beforehand. Only the ways the product has a field for.
 * A field of the organization (ADR-0120 §12) says so, and the product stops using it instead of archiving it. A field of the product is offered to the organization's
 * administrator (`canPromote`) to pass to the organization (§5).
 */
const props = defineProps<{ catalog: CustomFieldCatalog; canPromote?: boolean }>();
const emit = defineEmits<{ edit: [field: CustomField]; archive: [field: CustomField]; promote: [field: CustomField] }>();
const { t } = useI18n();
const headingId = useId();

const fields = computed(() => contextFields(props.catalog));
const examples = computed(() => contextExamples(props.catalog));
const hasExamples = computed(() => Object.keys(examples.value).length > 0);
</script>

<template>
  <section
    class="context"
    data-part="form-context"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="context__title sr-only"
    >
      {{ t('config.formFields.context.title') }}
    </h2>
    <p class="cfg-muted context__hint">
      {{ t('config.formFields.context.hint') }}
    </p>
    <p
      v-if="fields.length === 0"
      class="cfg-muted context__hint"
      data-part="context-empty"
    >
      {{ t('config.formFields.context.empty') }}
    </p>
    <ul
      v-else
      class="context__list"
      :aria-label="t('config.formFields.context.list')"
    >
      <li
        v-for="field in fields"
        :key="field.id"
        class="context__item"
        data-part="context-field"
        :data-key="field.key"
      >
        <div class="context__about">
          <span class="cfg-strong">{{ field.label }}</span>
          <OrganizationFieldBadge v-if="isAdopted(field)" />
          <code class="context__key">{{ field.key }}</code>
          <span
            class="context__trust"
            data-part="context-trust"
          >{{ t(`config.formFields.trusts.${field.trust ?? 'PAGE'}.name`) }}</span>
          <span class="context__sentence">{{ t(`config.formFields.trusts.${field.trust ?? 'PAGE'}.sentence`) }}</span>
          <span
            v-if="isUnifyingField(field)"
            class="context__sentence"
            data-part="unifying"
          >{{ t('config.formFields.unifying') }}</span>
        </div>
        <div class="cfg-actions">
          <UiButton
            variant="quiet"
            data-part="edit"
            :aria-label="t('config.formFields.context.editOf', { name: field.label })"
            :disabled="isUnifyingField(field)"
            @click="emit('edit', field)"
          >
            {{ t('config.formFields.edit') }}
          </UiButton>
          <UiButton
            v-if="canPromote && !isAdopted(field) && !isUnifyingField(field)"
            variant="quiet"
            data-part="promote"
            :aria-label="t('config.formFields.organization.promoteOf', { name: field.label })"
            @click="emit('promote', field)"
          >
            {{ t('config.formFields.organization.promote') }}
          </UiButton>
          <UiButton
            v-if="!isUnifyingField(field)"
            variant="quiet"
            :data-part="isAdopted(field) ? 'stop-using' : 'archive'"
            :aria-label="isAdopted(field) ? t('config.formFields.organization.stopUsingOf', { name: field.label }) : t('config.formFields.context.archiveOf', { name: field.label })"
            @click="emit('archive', field)"
          >
            {{ isAdopted(field) ? t('config.formFields.organization.stopUsing') : t('config.formFields.archive') }}
          </UiButton>
        </div>
      </li>
    </ul>

    <div
      v-if="hasExamples"
      class="context__examples"
      data-part="context-examples"
    >
      <h3 class="context__subtitle">
        {{ t('config.formFields.context.howTitle') }}
      </h3>
      <p class="cfg-muted context__hint">
        {{ t('config.formFields.context.howHint') }}
      </p>
      <div
        v-if="examples.page"
        class="example"
        data-part="example-page"
      >
        <p class="example__caption">
          {{ t('config.formFields.context.page') }}
        </p>
        <pre class="example__code"><code>{{ examples.page.html }}</code></pre>
        <p class="example__caption">
          {{ t('config.formFields.context.pageScript') }}
        </p>
        <pre class="example__code"><code>{{ examples.page.script }}</code></pre>
      </div>
      <div
        v-if="examples.token"
        class="example"
        data-part="example-token"
      >
        <p class="example__caption">
          {{ t('config.formFields.context.token') }}
        </p>
        <pre class="example__code"><code>{{ examples.token }}</code></pre>
      </div>
      <p
        v-if="examples.page || examples.token"
        class="cfg-muted context__hint"
      >
        {{ t('config.formFields.context.api') }}
      </p>
      <div
        v-if="examples.hostOptions"
        class="example"
        data-part="example-host"
      >
        <p class="example__caption">
          {{ t('config.formFields.context.host') }}
        </p>
        <pre class="example__code"><code>{{ examples.hostOptions }}</code></pre>
      </div>
      <div
        v-if="examples.preselect"
        class="example"
        data-part="example-preselect"
      >
        <p class="example__caption">
          {{ t('config.formFields.context.preselect') }}
        </p>
        <pre class="example__code"><code>{{ examples.preselect.html }}</code></pre>
        <pre class="example__code"><code>{{ examples.preselect.script }}</code></pre>
      </div>
    </div>
  </section>
</template>

<style scoped>
.context {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.context__title {
  margin: 0;
  font-size: var(--text-md);
}

.context__subtitle {
  margin: 0;
  font-size: var(--text-sm);
}

.context__hint {
  margin: 0;
  font-size: var(--text-sm);
}

/* The fields and the examples are white raised surfaces on the canvas, as every list of the panel (DESIGN.md); the rows inside stay flat. */
.context__list,
.context__examples {
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.context__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.context__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
}

.context__item + .context__item {
  border-top: 1px solid var(--color-line);
}

.context__about {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  flex: 1 1 18rem;
}

.context__key {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.context__trust {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: 999px;
}

.context__sentence {
  flex-basis: 100%;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.context__examples,
.example {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.context__examples {
  margin-top: var(--space-2);
  padding: var(--space-4);
}

.example__caption {
  margin: 0;
  font-size: var(--text-sm);
}

/* The code as the product types it: monospace, kept on its lines, a long line wrapping rather than widening the page. */
.example__code {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
