<script setup lang="ts">
import { computed, onBeforeUpdate, onUpdated, ref } from 'vue';
import type { ServiceCatalog } from '@tasuke/sdk';
import { useCatalogDialog } from '../../composables/useServiceCatalog';
import type { CatalogAction, SubmitCatalog } from '../../composables/useServiceCatalog';
import { problemMessageKey } from '../../utils/problem';
import { reordered } from '../../utils/service-catalog';
import type { CatalogComponent, CatalogGroup } from '../../utils/service-catalog';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigFirstUse from '../config/ConfigFirstUse.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import ComponentDialog from './ComponentDialog.vue';
import ComponentRow from './ComponentRow.vue';
import GroupDialog from './GroupDialog.vue';
import ImpactTag from './ImpactTag.vue';
import SeenIn from './SeenIn.vue';

/**
 * ADR-0173 §3, §9: the components of the organization, by group and then without one. Only the administrator of the organization changes them; everyone else who opens Shirase
 * reads the same, with the state each one has from the open incidents.
 */
const props = defineProps<{ catalog: ServiceCatalog; administers: boolean; submit: SubmitCatalog }>();
const { t, te } = useI18n();
const nothing = computed(() => props.catalog.groups.length === 0 && props.catalog.components.length === 0);

const groupDialog = ref<{ group?: CatalogGroup }>();
const componentDialog = ref<{ component?: CatalogComponent; groupId: string | null }>();

// Deleting asks first.
const removing = ref<{ action: CatalogAction; name: string; text: string }>();
const removal = useCatalogDialog(props.submit);
function askRemoval(target: 'group' | 'component', { id, name }: { id: string; name: string }): void {
  removal.reset();
  removing.value = { action: { kind: `${target}.remove`, id }, name, text: t(`shirase.components.removeDialog.${target}`) };
}
async function remove(): Promise<void> {
  if (removing.value !== undefined && (await removal.run(removing.value.action))) removing.value = undefined;
}

// Reordering: the new place shows at once (`submit`), is said to a screen reader, and a refusal is said above the cards.
const moving = ref(false);
const moved = ref('');
const notice = ref<string>();
async function reorder<T extends { id: string; name: string }>(list: readonly T[], entry: T, offset: -1 | 1, action: (ids: string[]) => CatalogAction): Promise<void> {
  const next = reordered(list, entry.id, offset);
  if (next === undefined || moving.value) return;
  moving.value = true;
  moved.value = '';
  notice.value = undefined;
  const outcome = await props.submit(action(next.map((item) => item.id)));
  if (outcome.ok) moved.value = t('shirase.components.moved', { name: entry.name, position: next.indexOf(entry) + 1, count: next.length });
  else notice.value = t(problemMessageKey(outcome.code, (key) => te(key)));
  moving.value = false;
}
const reorderGroup = (group: CatalogGroup, offset: -1 | 1): Promise<void> => reorder(props.catalog.groups, group, offset, (groupIds) => ({ kind: 'group.order', groupIds }));
const reorderComponent = (groupId: string | null, list: readonly CatalogComponent[], component: CatalogComponent, offset: -1 | 1): Promise<void> =>
  reorder(list, component, offset, (componentIds) => ({ kind: 'component.order', groupId, componentIds }));

/** A browser drops the focus of what moves in the document, as a row does with a new order: what had it takes it again. */
let held: Element | null = null;
onBeforeUpdate(() => (held = document.activeElement));
onUpdated(() => {
  if ((document.activeElement === null || document.activeElement === document.body) && held instanceof HTMLElement && held.isConnected) held.focus();
});
</script>

<template>
  <div class="catalog">
    <p
      v-if="!administers"
      class="cfg-muted"
      data-part="read-only"
    >
      {{ t('shirase.components.readOnly') }}
    </p>
    <ConfigPageAction v-if="administers && !nothing">
      <UiButton
        data-part="new-group"
        @click="groupDialog = {}"
      >
        <UiIcon name="plus" />
        {{ t('shirase.components.newGroup') }}
      </UiButton>
    </ConfigPageAction>
    <UiNotice
      v-if="notice"
      tone="error"
      data-part="notice"
    >
      {{ notice }}
    </UiNotice>
    <p
      class="sr-only"
      aria-live="polite"
      data-part="moved"
    >
      {{ moved }}
    </p>

    <section
      v-if="nothing"
      class="cfg-card catalog__first"
    >
      <h2>{{ t('shirase.components.firstUse.title') }}</h2>
      <ConfigFirstUse :text="t('shirase.components.firstUse.text')">
        <div
          v-if="administers"
          class="catalog__actions"
        >
          <UiButton
            data-part="new-group"
            @click="groupDialog = {}"
          >
            {{ t('shirase.components.newGroup') }}
          </UiButton>
          <UiButton
            variant="secondary"
            data-part="add-component"
            @click="componentDialog = { groupId: null }"
          >
            {{ t('shirase.components.addComponent') }}
          </UiButton>
        </div>
      </ConfigFirstUse>
    </section>

    <section
      v-for="(group, at) in catalog.groups"
      :key="group.id"
      class="cfg-card catalog__card"
      data-part="group"
    >
      <header class="catalog__head">
        <h2>{{ group.name }}</h2>
        <ImpactTag :state="group.state" />
        <SeenIn
          :visibility="group.visibility"
          :widgets="catalog.widgets"
          :page="group.onStatusPage ? 'own' : undefined"
          :editable="administers"
        />
        <div
          v-if="administers"
          class="catalog__actions catalog__actions--end"
        >
          <UiButton
            class="catalog__wide"
            variant="quiet"
            data-part="edit-group"
            @click="groupDialog = { group }"
          >
            {{ t('shirase.components.editGroup') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="add-component"
            @click="componentDialog = { groupId: group.id }"
          >
            <UiIcon name="plus" />
            {{ t('shirase.components.addComponent') }}
          </UiButton>
          <UiMenu
            :label="t('config.moreActionsOf', { name: group.name })"
            part="group-menu"
            variant="icon"
            layer
          >
            <template #trigger>
              <UiIcon name="more" />
            </template>
            <template #default="{ choose }">
              <div class="menu__items">
                <UiButton
                  class="catalog__phone"
                  variant="quiet"
                  data-part="edit-group-item"
                  @click="choose(() => (groupDialog = { group }))"
                >
                  {{ t('shirase.components.editGroup') }}
                </UiButton>
                <UiButton
                  v-if="at > 0"
                  variant="quiet"
                  data-part="move-up"
                  :disabled="moving"
                  @click="choose(() => reorderGroup(group, -1))"
                >
                  {{ t('shirase.components.up') }}
                </UiButton>
                <UiButton
                  v-if="at < catalog.groups.length - 1"
                  variant="quiet"
                  data-part="move-down"
                  :disabled="moving"
                  @click="choose(() => reorderGroup(group, 1))"
                >
                  {{ t('shirase.components.down') }}
                </UiButton>
                <UiButton
                  v-if="group.components.length === 0"
                  variant="quiet"
                  data-part="remove-group"
                  @click="choose(() => askRemoval('group', group))"
                >
                  {{ t('shirase.components.removeGroup') }}
                </UiButton>
                <p
                  v-else
                  class="catalog__why"
                  data-part="not-empty"
                >
                  {{ t('shirase.components.notEmpty') }}
                </p>
              </div>
            </template>
          </UiMenu>
        </div>
      </header>
      <p
        v-if="group.components.length === 0"
        class="cfg-muted catalog__empty"
      >
        {{ t('shirase.components.emptyGroup') }}
      </p>
      <ul
        v-else
        class="catalog__rows"
      >
        <ComponentRow
          v-for="(component, index) in group.components"
          :key="component.id"
          :component="component"
          :widgets="catalog.widgets"
          :editable="administers"
          :first="index === 0"
          :last="index === group.components.length - 1"
          movable
          :moving="moving"
          @edit="componentDialog = { component, groupId: group.id }"
          @move="componentDialog = { component, groupId: group.id }"
          @remove="askRemoval('component', component)"
          @reorder="(offset) => reorderComponent(group.id, group.components, component, offset)"
        />
      </ul>
    </section>

    <section
      v-if="catalog.components.length > 0"
      class="cfg-card catalog__card"
      data-part="ungrouped"
    >
      <header class="catalog__head">
        <h2>{{ t('shirase.components.ungrouped') }}</h2>
        <div
          v-if="administers"
          class="catalog__actions catalog__actions--end"
        >
          <UiButton
            variant="quiet"
            data-part="add-component"
            @click="componentDialog = { groupId: null }"
          >
            <UiIcon name="plus" />
            {{ t('shirase.components.addComponent') }}
          </UiButton>
        </div>
      </header>
      <ul class="catalog__rows">
        <ComponentRow
          v-for="(component, index) in catalog.components"
          :key="component.id"
          :component="component"
          :widgets="catalog.widgets"
          :on-status-page="catalog.ungroupedOnStatusPage"
          :editable="administers"
          :first="index === 0"
          :last="index === catalog.components.length - 1"
          :movable="catalog.groups.length > 0"
          :moving="moving"
          @edit="componentDialog = { component, groupId: null }"
          @move="componentDialog = { component, groupId: null }"
          @remove="askRemoval('component', component)"
          @reorder="(offset) => reorderComponent(null, catalog.components, component, offset)"
        />
      </ul>
    </section>

    <GroupDialog
      :open="groupDialog !== undefined"
      :group="groupDialog?.group"
      :widgets="catalog.widgets"
      :submit="submit"
      @close="groupDialog = undefined"
    />
    <ComponentDialog
      :open="componentDialog !== undefined"
      :component="componentDialog?.component"
      :group-id="componentDialog?.groupId ?? null"
      :catalog="catalog"
      :submit="submit"
      @close="componentDialog = undefined"
    />
    <ConfigDialog
      :open="removing !== undefined"
      :title="t('shirase.components.removeDialog.title', { name: removing?.name ?? '' })"
      :submit-label="t('shirase.components.remove')"
      :busy="removal.busy.value"
      :error="removal.code.value"
      @submit="remove"
      @close="removing = undefined"
    >
      <p>{{ removing?.text }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.catalog {
  display: grid;
  gap: var(--space-4);
}

.catalog__first,
.catalog__card {
  display: grid;
  gap: var(--space-2);
}

.catalog__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}

.catalog__head h2 {
  min-width: 0;
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

.catalog__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.catalog__actions--end {
  margin-inline-start: auto;
}

.catalog__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.catalog__why {
  max-width: 16rem;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

@media (min-width: 48rem) {
  .catalog .catalog__phone {
    display: none;
  }
}

/* A phone: one line with what is done most, starting where the texts start, and the menu, in the column of the ones of the rows, with the rest. */
@media (max-width: 47.99rem) {
  .catalog .catalog__wide {
    display: none;
  }

  .catalog__actions--end {
    flex: 1 1 100%;
    justify-content: space-between;
    margin-inline-start: calc(var(--space-4) * -1);
  }
}
</style>
