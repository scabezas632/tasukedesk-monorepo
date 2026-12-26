<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import { APPLICATIONS } from '../../utils/applications';
import type { ApplicationId } from '../../utils/applications';
import { MAX_CONTACT_SEARCH_LENGTH } from '../../utils/contacts';
import type { ProductChoice } from '../../utils/platform-admin';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/** How «Personas» is narrowed: a name, any application and any product. On a phone the two selects open from «Filtrar», which says how many are on. */
const props = defineProps<{ search: string; application: ApplicationId | ''; productId: string; products: readonly ProductChoice[] }>();
const emit = defineEmits<{ 'update:search': [text: string]; 'update:application': [application: ApplicationId | '']; 'update:productId': [productId: string] }>();
const { t } = useI18n();

const applicationOptions = computed(() => APPLICATIONS.map((value) => ({ value, label: t(`shell.applications.${value}`) })));
const productOptions = computed(() => [...props.products].sort((a, b) => a.name.localeCompare(b.name)).map((product) => ({ value: product.id, label: product.name })));
/** ADR-0173 §9: «Publicador» has no product, so none is offered with Shirase. */
const withProducts = computed(() => props.application !== 'shirase');
function chosen(value: string): void {
  const next = APPLICATIONS.find((id) => id === value) ?? '';
  if (next === 'shirase' && props.productId !== '') emit('update:productId', '');
  emit('update:application', next);
}

const on = computed(() => [props.application, props.productId].filter((value) => value !== '').length);
const open = ref(false);
const panelId = useId();
const toggle = useTemplateRef<{ $el: HTMLElement }>('toggle');
async function close(): Promise<void> {
  if (!open.value) return;
  open.value = false;
  await nextTick();
  toggle.value?.$el.focus();
}
</script>

<template>
  <div
    class="filters"
    role="search"
  >
    <div class="filters__search">
      <UiIcon
        class="filters__glass"
        name="search"
        :size="18"
      />
      <UiInput
        data-part="search"
        type="search"
        hide-label
        :model-value="search"
        :label="t('platform.agents.search')"
        :maxlength="MAX_CONTACT_SEARCH_LENGTH"
        :control-attrs="{ placeholder: t('platform.agents.search') }"
        @update:model-value="(text) => emit('update:search', text)"
      />
    </div>
    <UiButton
      ref="toggle"
      class="filters__toggle"
      variant="secondary"
      data-part="filters-toggle"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="panelId"
      @click="open = !open"
      @keydown.esc="close"
    >
      <span class="filters__toggle-words">
        <UiIcon
          name="sliders"
          :size="18"
        />
        {{ on === 0 ? t('platform.agents.filters') : t('platform.agents.filtersOn', { count: on }) }}
      </span>
    </UiButton>
    <div
      :id="panelId"
      class="filters__selects"
      :class="{ 'filters__selects--open': open }"
      @keydown.esc="close"
    >
      <UiSelect
        data-part="application-filter"
        hide-label
        :model-value="application"
        :label="t('platform.agents.application')"
        :placeholder="t('platform.agents.allApplications')"
        :options="applicationOptions"
        @update:model-value="chosen"
      />
      <UiSelect
        v-if="withProducts"
        data-part="product-filter"
        hide-label
        :model-value="productId"
        :label="t('platform.agents.filter')"
        :placeholder="t('platform.agents.filterAll')"
        :options="productOptions"
        @update:model-value="(value) => emit('update:productId', value)"
      />
    </div>
  </div>
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-3);
}

.filters__search {
  position: relative;
  flex: 0 1 18rem;
  min-width: 0;
}

.filters__glass {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: var(--space-3);
  transform: translateY(-50%);
  color: var(--color-ink-muted);
  pointer-events: none;
}

.filters__search :deep(.field__control) {
  width: 100%;
  padding-inline-start: 2.5rem;
}

.filters__toggle {
  display: none;
}

.filters__toggle-words {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.filters__selects {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

@media (max-width: 47.99rem) {
  .filters {
    gap: var(--space-2);
    padding: 0;
  }

  .filters__search {
    flex: 1 1 10rem;
  }

  .filters__toggle {
    display: inline-flex;
  }

  .filters__selects {
    display: none;
    flex: 1 1 100%;
  }

  .filters__selects--open {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
  }

  .filters__selects--open :deep(select) {
    width: 100%;
  }
}
</style>
