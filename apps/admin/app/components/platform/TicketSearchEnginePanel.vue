<script setup lang="ts">
import { ref, useId, watch } from 'vue';
import type { TicketSearchEngineView, TicketSearchEngineViewEngine } from '@tasuke/sdk';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * ADR-0082 §2, «Motor de búsqueda» (presentational): the engine the organization searches tickets with, MongoDB's text indexes (the default, always there) or Atlas Search. Atlas
 * is offered disabled, with the reason, where the store does not have it. While Atlas is chosen the card says where its index stands: being prepared (the text indexes answer
 * meanwhile), failed (with a retry that chooses Atlas again, which repairs it), missing in part (an organization that chose Atlas before the messages index existed: the same
 * retry creates it, phase B), outdated (a previous definition, which may lack what a search asks for, so the text indexes answer until the same retry updates it: phase C), or unknown. An availability the API could not read (`null`) keeps Atlas on offer with a neutral
 * notice: only a store known to lack it disables the option. The page saves what is emitted; the API decides who may choose (TENANT_ADMIN).
 */
const props = withDefaults(defineProps<{ view: TicketSearchEngineView; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ choose: [engine: TicketSearchEngineViewEngine] }>();
const { t } = useI18n();
const groupName = `search-engine-${useId()}`;
const ENGINES: readonly TicketSearchEngineViewEngine[] = ['text', 'atlas'];

const selected = ref<TicketSearchEngineViewEngine>(props.view.engine);
watch(
  () => props.view.engine,
  (engine) => {
    selected.value = engine;
  },
);
// A save that ends without a new view (refused, e.g. a 409) leaves the engine in force checked again, never the unsaved choice (T8/T9 review).
watch(
  () => props.busy,
  (busy, wasBusy) => {
    if (wasBusy && !busy) selected.value = props.view.engine;
  },
);
const disabled = (engine: TicketSearchEngineViewEngine): boolean => engine === 'atlas' && props.view.atlas.available === false;
</script>

<template>
  <ConfigCard
    :title="t('ticketSearch.card.title')"
    :purpose="t('ticketSearch.card.purpose')"
  >
    <form
      class="engine"
      data-part="search-engine-form"
      novalidate
      @submit.prevent="emit('choose', selected)"
    >
      <fieldset class="engine__group">
        <legend class="engine__legend">
          {{ t('ticketSearch.legend') }}
        </legend>
        <label
          v-for="engine in ENGINES"
          :key="engine"
          class="engine__option"
          :class="{ 'engine__option--disabled': disabled(engine) }"
          :data-part="`search-engine-${engine}`"
        >
          <input
            v-model="selected"
            type="radio"
            :name="groupName"
            :value="engine"
            :disabled="disabled(engine)"
          >
          <span class="engine__option-text">
            <strong>{{ t(`ticketSearch.engine.${engine}.label`) }}</strong>
            <span class="engine__hint">{{ t(`ticketSearch.engine.${engine}.hint`) }}</span>
            <span
              v-if="disabled(engine)"
              class="engine__reason"
              data-part="search-engine-atlas-unavailable"
            >{{ t('ticketSearch.atlas.unavailable') }}</span>
          </span>
        </label>
      </fieldset>

      <template v-if="view.engine === 'atlas'">
        <p
          v-if="view.atlas.status === 'building'"
          class="engine__notice"
          role="status"
          data-part="search-engine-building"
        >
          {{ t('ticketSearch.atlas.building') }}
        </p>
        <p
          v-else-if="view.atlas.status === 'ready'"
          class="engine__hint"
          data-part="search-engine-ready"
        >
          {{ t('ticketSearch.atlas.ready') }}
        </p>
        <div
          v-else-if="view.atlas.status === 'failed'"
          class="engine__failed"
          role="alert"
          data-part="search-engine-failed"
        >
          <p>{{ t('ticketSearch.atlas.failed') }}</p>
          <UiButton
            variant="secondary"
            data-part="search-engine-retry"
            :busy="busy"
            @click="emit('choose', 'atlas')"
          >
            {{ t('ticketSearch.atlas.retry') }}
          </UiButton>
        </div>
        <div
          v-else-if="view.atlas.status === 'missing'"
          class="engine__missing"
          role="status"
          data-part="search-engine-missing"
        >
          <p>{{ t('ticketSearch.atlas.missing') }}</p>
          <UiButton
            variant="secondary"
            data-part="search-engine-retry"
            :busy="busy"
            @click="emit('choose', 'atlas')"
          >
            {{ t('ticketSearch.atlas.retry') }}
          </UiButton>
        </div>
        <div
          v-else-if="view.atlas.status === 'outdated'"
          class="engine__missing"
          role="status"
          data-part="search-engine-outdated"
        >
          <p>{{ t('ticketSearch.atlas.outdated') }}</p>
          <UiButton
            variant="secondary"
            data-part="search-engine-retry"
            :busy="busy"
            @click="emit('choose', 'atlas')"
          >
            {{ t('ticketSearch.atlas.retry') }}
          </UiButton>
        </div>
      </template>
      <p
        v-if="view.atlas.status === 'unknown' && (view.engine === 'atlas' || view.atlas.available === null)"
        class="engine__notice"
        role="status"
        data-part="search-engine-unknown"
      >
        {{ t(view.atlas.available === null ? 'ticketSearch.atlas.availabilityUnknown' : 'ticketSearch.atlas.unknown') }}
      </p>

      <div class="engine__actions cfg-card__foot">
        <UiButton
          type="submit"
          data-part="search-engine-save"
          :busy="busy"
        >
          {{ t('ticketSearch.save') }}
        </UiButton>
      </div>
    </form>
  </ConfigCard>
</template>

<style scoped>
.engine {
  display: grid;
  gap: var(--space-4);
  max-width: 40rem;
}

.engine__group {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.engine__legend {
  margin-bottom: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.engine__option {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.engine__option--disabled {
  background: var(--color-surface-sunken);
}

.engine__option-text {
  display: grid;
  gap: var(--space-1);
}

.engine__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.engine__reason {
  font-size: var(--text-sm);
  font-weight: 600;
}

.engine__notice {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.engine__failed {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.engine__missing {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.engine__actions {
  display: grid;
  justify-items: start;
}
</style>
