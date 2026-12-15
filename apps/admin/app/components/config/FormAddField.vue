<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * ADR-0152 §5: «Agregar campo» as a split button. Its main part adds a new field; the arrow opens a menu with both ways, each with its sentence: «Campo nuevo» (only for this product) and
 * «De la organización» (a field other products already share). Without the organization's fields (`organization` false: they could not be read) there is one way to add and so no arrow.
 * What cannot be done is disabled: nothing at the limit of active fields (`limitReached`), and no field of the organization when the product already uses them all (`adoptable` false).
 */
defineProps<{ limitReached: boolean; organization: boolean; adoptable: boolean }>();
const emit = defineEmits<{ new: []; organization: [] }>();
const { t } = useI18n();
</script>

<template>
  <div
    class="split"
    :class="{ 'split--single': !organization }"
  >
    <UiButton
      class="split__main"
      data-part="new-field"
      :disabled="limitReached"
      @click="emit('new')"
    >
      <span class="split__label"><UiIcon
        name="plus"
        :size="16"
      />{{ t('config.formFields.add') }}</span>
    </UiButton>
    <UiMenu
      v-if="organization"
      class="split__menu"
      variant="action"
      :label="t('config.formFields.addMenu.label')"
      part="add-menu"
      trigger-class="split__arrow"
      panel-role="menu"
      layer
    >
      <template #trigger>
        <UiIcon
          name="chevron-down"
          :size="16"
        />
      </template>
      <template #default="{ choose }">
        <div class="menu__items split__items">
          <UiButton
            variant="quiet"
            data-part="add-new"
            role="menuitem"
            :disabled="limitReached"
            @click="choose(() => emit('new'))"
          >
            <span class="split__option">
              <span class="split__item">{{ t('config.formFields.addMenu.new') }}</span>
              <span class="split__hint">{{ t('config.formFields.addMenu.newHint') }}</span>
            </span>
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="add-organization-field"
            role="menuitem"
            :disabled="limitReached || !adoptable"
            @click="choose(() => emit('organization'))"
          >
            <span class="split__option">
              <span class="split__item">{{ t('config.formFields.addMenu.organization') }}</span>
              <span class="split__hint">{{ t('config.formFields.addMenu.organizationHint') }}</span>
            </span>
          </UiButton>
        </div>
      </template>
    </UiMenu>
  </div>
</template>

<style scoped>
.split {
  display: flex;
}

.split__label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

/* The two parts are one button: the main part keeps its left corners and the arrow its right ones, with a hairline between. */
.split:not(.split--single) .split__main {
  border-start-end-radius: 0;
  border-end-end-radius: 0;
}

.split__menu :deep(.split__arrow) {
  height: 100%;
  padding-inline: var(--space-3);
  border-start-start-radius: 0;
  border-end-start-radius: 0;
  border-inline-start: 1px solid var(--color-action-ink);
}

.split__items {
  width: 17.5rem;
  padding: var(--space-2);
}

.split__option {
  display: grid;
  justify-items: start;
  gap: 2px;
  text-align: start;
}

.split__item {
  font-weight: 700;
}

.split__hint {
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}
</style>
