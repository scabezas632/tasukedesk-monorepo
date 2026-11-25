<script setup lang="ts">
import { computed, ref } from 'vue';
import type { BulkCustomFieldAdoptionResult, CustomFieldUnification, CustomFieldUnifications, OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { fieldSentenceKeys } from '../../utils/custom-fields';
import type { FieldDraft } from '../../utils/custom-fields';
import { activeOrganizationFields, archivedOrganizationFields, namesOfProducts, organizationAddRequestOf, organizationChangeRequestOf, organizationFieldLimit } from '../../utils/organization-fields';
import type { ProductChoice } from '../../utils/platform-admin';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import CustomFieldDialog from '../config/CustomFieldDialog.vue';
import OrganizationFieldAdoptDialog from './OrganizationFieldAdoptDialog.vue';
import OrganizationFieldUnifyDialog from './OrganizationFieldUnifyDialog.vue';

/**
 * «Campos de la organización» (ADR-0120 §12): the data every product of the organization may share, kept by its administrator. Each field is said by its name, its key
 * and what the customer does with it, with the count against the organization's limit; it is added (its kind, fixed for life, and its shared part), edited (only the
 * name, the help and the fixed options, which every product that uses it reads at once), archived (it leaves the new forms of every product; refused, naming the
 * products, while it decides another field there) and restored (no product uses it again until it adds it). «Usar en productos» adopts it in several products at once;
 * «Unificar productos» turns a product's own field of the same key into it (ADR-0120 §5), in a background task whose progress the dialog follows.
 * What each product decides (rule, condition, who sees it) is on that product's «Formulario» page. The API decides; its refusals are said in words.
 */
const props = defineProps<{
  catalog: OrganizationCustomFieldCatalog;
  products: readonly ProductChoice[];
  submit: SubmitAction;
  adopt: (fieldId: string, productIds: string[]) => Promise<BulkCustomFieldAdoptionResult>;
  loadUnifications: (fieldId: string) => Promise<CustomFieldUnifications>;
  unify: (fieldId: string, productId: string, localFieldId: string) => Promise<CustomFieldUnification>;
}>();
const emit = defineEmits<{ unified: [] }>();
const { t } = useI18n();

const active = computed(() => activeOrganizationFields(props.catalog));
const archived = computed(() => archivedOrganizationFields(props.catalog));
const limit = computed(() => organizationFieldLimit(props.catalog));

// Adding and editing share the field dialog of «Formulario», asking only what belongs to the organization.
const editing = ref<OrganizationCustomField>();
const dialogOpen = ref(false);
const saveAction = useDialogAction(props.submit);
function openDialog(field: OrganizationCustomField | undefined): void {
  editing.value = field;
  saveAction.reset();
  dialogOpen.value = true;
}
async function save(draft: FieldDraft): Promise<void> {
  const field = editing.value;
  const ok =
    field === undefined
      ? await saveAction.run({ kind: 'organizationField.add', field: organizationAddRequestOf(draft) })
      : await saveAction.run({ kind: 'organizationField.change', fieldId: field.id, field: organizationChangeRequestOf(draft) });
  if (ok) dialogOpen.value = false;
}

// §12: the products that use each field, by name, as the API gives them to the organization admin (nothing is said without that list).
const productNamesOf = (field: OrganizationCustomField | undefined): string | undefined => field?.adoptedBy?.map((product) => product.name).join(', ');
function usedBy(field: OrganizationCustomField): string | undefined {
  const names = productNamesOf(field);
  if (names === undefined) return undefined;
  return names === '' ? t('organizationFields.usedByNone') : t('organizationFields.usedBy', { products: names });
}

// Archiving says first what happens in the products, and which ones it leaves; a field still in use is refused, naming the products.
const archiving = ref<OrganizationCustomField>();
const archiveUsedBy = computed(() => {
  const names = productNamesOf(archiving.value);
  if (names === undefined) return undefined;
  return names === '' ? t('organizationFields.archiveUsedByNone') : t('organizationFields.archiveUsedBy', { products: names });
});
const archiveAction = useDialogAction(props.submit);
const inUse = computed(() => {
  const productIds = archiveAction.productIds.value;
  if (productIds === undefined || productIds.length === 0) return undefined;
  const { names, unknown } = namesOfProducts(productIds, props.products);
  const listed = names.join(', ');
  if (unknown === 0) return t('organizationFields.inUse', { products: listed });
  return names.length === 0 ? t('organizationFields.inUseUnknown', { count: unknown }) : t('organizationFields.inUseMore', { products: listed, count: unknown });
});
function openArchive(field: OrganizationCustomField): void {
  archiving.value = field;
  archiveAction.reset();
}
async function archive(): Promise<void> {
  const field = archiving.value;
  if (field === undefined) return;
  if (await archiveAction.run({ kind: 'organizationField.archive', fieldId: field.id })) archiving.value = undefined;
}

const restoring = ref<OrganizationCustomField>();
const restoreAction = useDialogAction(props.submit);
function openRestore(field: OrganizationCustomField): void {
  restoring.value = field;
  restoreAction.reset();
}
async function restore(): Promise<void> {
  const field = restoring.value;
  if (field === undefined) return;
  if (await restoreAction.run({ kind: 'organizationField.restore', fieldId: field.id })) restoring.value = undefined;
}

const adopting = ref<OrganizationCustomField>();
const unifying = ref<OrganizationCustomField>();
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <p
        class="panel__count cfg-muted"
        data-part="field-count"
      >
        {{ t('config.formFields.count', { active: limit.active, max: limit.max }) }}
      </p>
      <ConfigPageAction>
        <UiButton
          data-part="new-field"
          :disabled="limit.reached"
          @click="openDialog(undefined)"
        >
          {{ t('config.formFields.add') }}
        </UiButton>
      </ConfigPageAction>
    </div>
    <UiNotice
      v-if="limit.reached"
      tone="warning"
      data-part="limit-reached"
    >
      {{ t('organizationFields.limitReached', { max: limit.max }) }}
    </UiNotice>
    <UiNotice
      tone="fact"
      data-part="shared-help"
    >
      {{ t('organizationFields.sharedHelp') }} {{ t('config.formFields.noPersonalData') }}
    </UiNotice>

    <UiState
      v-if="active.length === 0"
      kind="empty"
      :title="t('organizationFields.empty.title')"
      :description="t('organizationFields.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('organizationFields.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('config.formFields.columns.field') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="field in active"
          :key="field.id"
          role="row"
          data-part="field"
          :data-key="field.key"
        >
          <td role="cell" :data-label="t('config.formFields.columns.field')">
            <span
              class="cfg-strong"
              data-part="field-name"
            >{{ field.label }}</span>
            <code class="field__key">{{ field.key }}</code>
            <span
              v-for="sentence in fieldSentenceKeys(field)"
              :key="sentence"
              class="field__sentence"
              data-part="field-sentence"
            >{{ t(sentence) }}</span>
            <span
              v-if="usedBy(field) !== undefined"
              class="field__sentence cfg-muted"
              data-part="used-by"
            >{{ usedBy(field) }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="edit"
                @click="openDialog(field)"
              >
                {{ t('config.formFields.edit') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="adopt"
                @click="adopting = field"
              >
                {{ t('organizationFields.adopt.action') }}
              </UiButton>
              <UiMenu
                :label="t('config.moreActionsOf', { name: field.label })"
                part="row-menu"
                floating
                panel-class="row-menu__panel"
              >
                <template #trigger>
                  <span
                    class="row-menu__dots"
                    aria-hidden="true"
                  >⋯</span>
                </template>
                <template #default="{ choose }">
                  <div class="menu__items">
                    <UiButton
                      variant="quiet"
                      data-part="unify"
                      @click="choose(() => (unifying = field))"
                    >
                      {{ t('organizationFields.unify.action') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      data-part="archive"
                      @click="choose(() => openArchive(field))"
                    >
                      {{ t('config.formFields.archive') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <section
      v-if="archived.length > 0"
      class="archived"
      data-part="archived-fields"
    >
      <h2 class="archived__title">
        {{ t('config.formFields.archivedTitle') }}
      </h2>
      <p class="cfg-muted archived__hint">
        {{ t('organizationFields.archivedHint') }}
      </p>
      <ul class="archived__list">
        <li
          v-for="field in archived"
          :key="field.id"
          class="archived__item"
          data-part="archived-field"
        >
          <span class="cfg-strong">{{ field.label }}</span>
          <code class="field__key">{{ field.key }}</code>
          <UiButton
            variant="quiet"
            data-part="restore"
            :disabled="limit.reached"
            @click="openRestore(field)"
          >
            {{ t('config.formFields.restore') }}
          </UiButton>
        </li>
      </ul>
    </section>

    <CustomFieldDialog
      :open="dialogOpen"
      :field="editing"
      audience="organization"
      :busy="saveAction.busy.value"
      :error="saveAction.error.value"
      :error-field="saveAction.field.value"
      :error-reason="saveAction.reason.value"
      @submit="save"
      @close="dialogOpen = false"
    />

    <ConfigDialog
      :open="archiving !== undefined"
      :title="t('config.formFields.archiveTitle', { name: archiving?.label ?? '' })"
      :submit-label="t('config.formFields.archive')"
      :busy="archiveAction.busy.value"
      :error="inUse === undefined ? archiveAction.error.value : undefined"
      @submit="archive"
      @close="archiving = undefined"
    >
      <p>{{ t('organizationFields.archiveText') }}</p>
      <p
        v-if="archiveUsedBy !== undefined"
        data-part="archive-used-by"
      >
        {{ archiveUsedBy }}
      </p>
      <UiNotice
        v-if="inUse !== undefined"
        tone="error"
        data-part="in-use"
      >
        {{ inUse }}
      </UiNotice>
    </ConfigDialog>

    <ConfigDialog
      :open="restoring !== undefined"
      :title="t('config.formFields.restoreTitle', { name: restoring?.label ?? '' })"
      :submit-label="t('config.formFields.restore')"
      :busy="restoreAction.busy.value"
      :error="restoreAction.error.value"
      @submit="restore"
      @close="restoring = undefined"
    >
      <p>{{ t('organizationFields.restoreText') }}</p>
    </ConfigDialog>

    <OrganizationFieldAdoptDialog
      :field="adopting"
      :products="products"
      :adopt="adopt"
      @close="adopting = undefined"
    />

    <OrganizationFieldUnifyDialog
      :field="unifying"
      :products="products"
      :load="loadUnifications"
      :unify="unify"
      @unified="emit('unified')"
      @close="unifying = undefined"
    />
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}

.panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
}

.panel__count {
  flex: 1 1 18rem;
  margin: 0;
  font-size: var(--text-sm);
}

.field__key {
  margin-inline-start: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.field__sentence {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.row-menu__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

.panel :deep(.row-menu__panel) {
  inset-inline: auto 0;
  min-width: 14rem;
  padding: var(--space-1);
  text-align: start;
}

.archived {
  display: grid;
  gap: var(--space-2);
}

.archived__title {
  margin: 0;
  font-size: var(--text-md);
}

.archived__hint {
  margin: 0;
  font-size: var(--text-sm);
}

.archived__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.archived__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
</style>
