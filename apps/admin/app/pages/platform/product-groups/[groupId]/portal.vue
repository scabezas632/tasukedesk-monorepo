<script setup lang="ts">
import { computed, provide, ref } from 'vue';
import type { AcademyPortal, PreviewGroupAcademyPortalRequest } from '@tasuke/sdk';
import { CONFIG_PAGE_ACTIONS } from '../../../../components/config/config-page-actions';
import UnsavedChangesDialog from '../../../../components/config/UnsavedChangesDialog.vue';
import PortalPanel from '../../../../components/dojo/portal/PortalPanel.vue';
import { useProductGroup } from '../../../../components/platform/product-group-context';
import UiButton from '../../../../components/ui/UiButton.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { useUnsavedChanges } from '../../../../composables/useUnsavedChanges';
import { portalPath } from '../../../../utils/academy-portal';
import { problemCode } from '../../../../utils/problem';
import { productGroupAddress } from '../../../../utils/product-groups';

/**
 * «Portal de la academia», a tab of a group's page (ADR-0176 §1): the site where its customers read the articles and paths of its products. It is read only on this tab, and a failed read is said
 * here, with its retry. «Guardar cambios» stays in the section: the page header is not about it.
 */
const { t } = useI18n();
const api = useApi();
const { selfHosted } = useWorkspace();
const { group, submit: send } = useProductGroup();
provide(CONFIG_PAGE_ACTIONS, '');

const owner = computed(() => ({ groupId: group.value.id }));
const portal = useAsyncData(
  () => `product-group-portal-${group.value.id}`,
  () => api<AcademyPortal>(portalPath(owner.value)),
  { watch: [() => group.value.id] },
);
const error = computed(() => (portal.error.value === undefined || portal.error.value === null ? undefined : problemCode(portal.error.value)));
const draw = (request: PreviewGroupAcademyPortalRequest): Promise<string> => api<string>(`${portalPath(owner.value)}/preview`, { method: 'POST', body: request });
const address = computed(() => productGroupAddress(group.value.id));

const dirty = ref(false);
/** Once it could not be read there is nothing being written: its panel is gone, and said nothing more. */
const unsaved = useUnsavedChanges(computed(() => error.value === undefined && dirty.value), () => false);
</script>

<template>
  <section
    class="portal"
    data-part="group-portal"
    :aria-label="t('dojo.portal.title')"
  >
    <h2 class="portal__title">
      {{ t('dojo.portal.title') }}
    </h2>
    <p class="portal__text">
      {{ t('dojo.portal.descriptionOfGroup') }}
    </p>
    <UiState
      v-if="error !== undefined"
      kind="error"
      :code="error"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="portal-retry"
          @click="portal.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <PortalPanel
      v-else-if="portal.data.value"
      :key="group.id"
      :owner="owner"
      :portal="portal.data.value"
      :identity-to="`${address}/identity`"
      name-to=""
      :look-to="`${address}/appearance`"
      :self-hosted="selfHosted"
      :draw="draw"
      :submit="(action) => send(action, () => portal.refresh())"
      @dirty="dirty = $event"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </section>
</template>

<style scoped>
.portal {
  display: grid;
  gap: var(--space-3);
}

.portal__title {
  margin: 0;
  font-size: var(--text-lg);
}

.portal__text {
  margin: 0;
  max-width: 70ch;
  color: var(--color-ink-muted);
}
</style>
