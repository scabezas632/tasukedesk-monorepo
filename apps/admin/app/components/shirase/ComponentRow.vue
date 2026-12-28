<script setup lang="ts">
import type { CatalogComponent, CatalogWidget } from '../../utils/service-catalog';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import ImpactTag from './ImpactTag.vue';
import SeenIn from './SeenIn.vue';

/** One component: its name, its description, where it is seen when it has no group (`onStatusPage`: in the general page too), and what the administrator may do with it. */
defineProps<{ component: CatalogComponent; widgets: readonly CatalogWidget[]; onStatusPage?: boolean; editable: boolean; first: boolean; last: boolean; movable: boolean; moving: boolean }>();
const emit = defineEmits<{ edit: []; move: []; remove: []; reorder: [offset: -1 | 1] }>();
const { t } = useI18n();
</script>

<template>
  <li
    class="component"
    data-part="component"
  >
    <div class="component__words">
      <p class="component__line">
        <span
          class="cfg-strong"
          data-part="component-name"
        >{{ component.name }}</span>
        <span
          v-if="component.description"
          class="component__description"
        >{{ component.description }}</span>
      </p>
      <SeenIn
        v-if="component.visibility"
        class="component__seen"
        :visibility="component.visibility"
        :widgets="widgets"
        :page="onStatusPage ? 'general' : undefined"
        :editable="editable"
      />
    </div>
    <ImpactTag :state="component.state" />
    <UiMenu
      v-if="editable"
      :label="t('config.moreActionsOf', { name: component.name })"
      part="component-menu"
      variant="icon"
      layer
    >
      <template #trigger>
        <UiIcon name="more" />
      </template>
      <template #default="{ choose }">
        <div class="menu__items">
          <UiButton
            variant="quiet"
            data-part="edit-component"
            @click="choose(() => emit('edit'))"
          >
            {{ t('shirase.components.edit') }}
          </UiButton>
          <UiButton
            v-if="movable"
            variant="quiet"
            data-part="move-component"
            @click="choose(() => emit('move'))"
          >
            {{ t('shirase.components.move') }}
          </UiButton>
          <UiButton
            v-if="!first"
            variant="quiet"
            data-part="move-up"
            :disabled="moving"
            @click="choose(() => emit('reorder', -1))"
          >
            {{ t('shirase.components.up') }}
          </UiButton>
          <UiButton
            v-if="!last"
            variant="quiet"
            data-part="move-down"
            :disabled="moving"
            @click="choose(() => emit('reorder', 1))"
          >
            {{ t('shirase.components.down') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="remove-component"
            @click="choose(() => emit('remove'))"
          >
            {{ t('shirase.components.remove') }}
          </UiButton>
        </div>
      </template>
    </UiMenu>
  </li>
</template>

<style scoped>
.component {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--tap);
  padding-block: var(--space-2);
  border-top: 1px solid var(--color-line);
}

.component__words {
  flex: 1;
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.component__line {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-3);
  overflow-wrap: anywhere;
}

.component__description {
  color: var(--color-ink-muted);
}

/* On a phone the name shares its line with the state and the menu, and where it is seen needs one of its own. */
@media (max-width: 47.99rem) {
  .component {
    flex-wrap: wrap;
    row-gap: 0;
  }

  .component__words {
    display: contents;
  }

  .component__line {
    flex: 1;
    min-width: 0;
  }

  .component__seen {
    order: 1;
    flex-basis: 100%;
  }
}
</style>
