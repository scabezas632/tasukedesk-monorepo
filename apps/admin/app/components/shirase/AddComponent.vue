<script setup lang="ts">
import { computed } from 'vue';
import type { ServiceCatalog } from '@tasuke/sdk';
import { catalogEntries, componentLabel } from '../../utils/bulletins';
import type { DraftForm } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/** The menu of the components that a bulletin does not name yet (`chosen` are the ones it does). One that a person adds enters «Con problemas». */
const props = defineProps<{ catalog: ServiceCatalog; chosen: DraftForm['components'] }>();
const emit = defineEmits<{ add: [component: DraftForm['components'][number]] }>();
const { t } = useI18n();

const left = computed(() => catalogEntries(props.catalog).filter((entry) => !props.chosen.some(({ componentId }) => componentId === entry.id)));
const add = (componentId: string): void => emit('add', { componentId, impact: 'DEGRADED' });
</script>

<template>
  <p
    v-if="left.length === 0"
    class="cfg-muted"
  >
    {{ t('shirase.bulletins.editor.noneLeft') }}
  </p>
  <UiMenu
    v-else
    :label="t('shirase.bulletins.editor.add')"
    part="add-component"
    variant="quiet"
    layer
  >
    <template #trigger>
      <UiIcon name="plus" />
      {{ t('shirase.bulletins.editor.add') }}
    </template>
    <template #default="{ choose }">
      <div class="menu__items choices">
        <UiButton
          v-for="entry in left"
          :key="entry.id"
          variant="quiet"
          data-part="component-choice"
          @click="choose(() => add(entry.id))"
        >
          {{ componentLabel(entry) }}
        </UiButton>
      </div>
    </template>
  </UiMenu>
</template>

<style scoped>
.choices {
  max-height: min(20rem, 60vh);
  overflow-y: auto;
}
</style>
