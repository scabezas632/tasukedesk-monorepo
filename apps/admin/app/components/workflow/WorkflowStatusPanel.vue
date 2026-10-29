<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Status, StatusCategory } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { CATEGORY_ORDER, cleanName, statusActions } from '../../utils/product-config';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The status mode of the canvas side panel (ADR-0093 §4). For a status of the catalogue it shows its category, which never changes (ADR-0027, golden rule 5: there is no control for it),
 * and offers what the catalogue screen offers: rename and archive, through the same configuration actions and with the same refusals said in words (the last active status of a category,
 * one the current workflow points at...). Without a status it creates one, and only there is the category chosen. These are catalogue actions: they apply at once, not when the workflow is
 * published, and the configuration the editor reads is read again after each (`submit`).
 */
/** `mode` says what the panel is for, never the presence of `status`: a status that is missing in `edit` mode shows nothing rather than the form that creates one. */
const props = defineProps<{ mode: 'edit' | 'create'; status: Status | undefined; productId: string; defaultNewStatusId: string; submit: SubmitAction; titleId: string }>();
const emit = defineEmits<{ close: []; addStep: [statusId: string] }>();
const { t, te } = useI18n();

const actions = computed(() => (props.status === undefined ? undefined : statusActions(props.status, props.defaultNewStatusId)));
const fieldError = (reason: 'EMPTY' | 'TOO_LONG'): string => t(reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong');
const refusal = (code: string | undefined): string | undefined => (code === undefined ? undefined : t(problemMessageKey(code, (key) => te(key))));

// Renaming an existing status: the field starts with its name.
const renameAction = useDialogAction(props.submit);
const renameDraft = ref(props.status?.name ?? '');
const renameError = ref<string>();
async function rename(): Promise<void> {
  const status = props.status;
  if (status === undefined) return;
  const name = cleanName(renameDraft.value);
  if (!name.ok) return void (renameError.value = fieldError(name.reason));
  renameError.value = undefined;
  if (name.value === status.name) return; // nothing to ask
  await renameAction.run({ kind: 'status.rename', productId: props.productId, statusId: status.id, name: name.value });
}

const archiveAction = useDialogAction(props.submit);
async function archive(): Promise<void> {
  const status = props.status;
  if (status === undefined) return;
  if (await archiveAction.run({ kind: 'status.archive', productId: props.productId, statusId: status.id })) emit('close');
}

// Creating a status: the one place where a category is chosen, and it must be.
const createAction = useDialogAction(props.submit);
const newName = ref('');
const newCategory = ref('');
const newNameError = ref<string>();
const categoryError = ref<string>();
const categoryOptions = computed(() => CATEGORY_ORDER.map((category) => ({ value: category, label: t(`tickets.category.${category}`) })));
async function create(): Promise<void> {
  const name = cleanName(newName.value);
  newNameError.value = name.ok ? undefined : fieldError(name.reason);
  categoryError.value = newCategory.value === '' ? t('config.workflow.canvas.categoryRequired') : undefined;
  if (!name.ok || newCategory.value === '') return;
  if (await createAction.run({ kind: 'status.add', productId: props.productId, name: name.value, category: newCategory.value as StatusCategory })) emit('close');
}
</script>

<template>
  <div
    class="status-panel"
    data-part="status-panel"
  >
    <h2
      :id="titleId"
      tabindex="-1"
      data-part="panel-title"
    >
      {{ mode === 'edit' ? (status?.name ?? '') : t('config.workflow.canvas.newStatus') }}
    </h2>
    <p
      class="cfg-muted"
      data-part="applies-now"
    >
      {{ t('config.workflow.canvas.appliesNow') }}
    </p>

    <template v-if="mode === 'edit' && status">
      <dl class="status-panel__facts">
        <dt>{{ t('config.statuses.categoryLabel') }}</dt>
        <dd data-part="status-category">
          {{ t(`tickets.category.${status.category}`) }}
        </dd>
      </dl>
      <p class="cfg-muted">
        {{ t('config.workflow.canvas.categoryFixed') }}
      </p>
      <p
        v-if="status.archived"
        class="cfg-tag cfg-tag--archived"
      >
        {{ t('config.archived') }}
      </p>

      <form
        v-if="actions?.rename"
        class="status-panel__form"
        novalidate
        data-part="rename-status"
        @submit.prevent="rename"
      >
        <UiInput
          v-model="renameDraft"
          data-part="status-name"
          :label="t('config.name.label')"
          required
          :error="renameError"
        />
        <UiButton
          type="submit"
          variant="secondary"
          data-part="rename-submit"
          :busy="renameAction.busy.value"
        >
          {{ t('config.statuses.rename') }}
        </UiButton>
        <p
          v-if="renameAction.error.value"
          class="status-panel__refusal"
          role="alert"
          data-part="rename-error"
        >
          {{ refusal(renameAction.error.value) }}
        </p>
      </form>

      <div
        v-if="actions?.archive"
        class="status-panel__archive"
      >
        <p class="cfg-muted">
          {{ t('config.statuses.archiveText') }}
        </p>
        <UiButton
          variant="secondary"
          data-part="archive-status"
          :busy="archiveAction.busy.value"
          @click="archive"
        >
          {{ t('config.statuses.archiveSubmit') }}
        </UiButton>
        <p
          v-if="archiveAction.error.value"
          class="status-panel__refusal"
          role="alert"
          data-part="archive-error"
        >
          {{ refusal(archiveAction.error.value) }}
        </p>
      </div>

      <div class="cfg-actions">
        <UiButton
          variant="quiet"
          data-part="close-panel"
          @click="emit('close')"
        >
          {{ t('common.close') }}
        </UiButton>
        <UiButton
          v-if="!status.archived"
          data-part="add-step"
          @click="emit('addStep', status.id)"
        >
          {{ t('config.workflow.editor.addStep') }}
        </UiButton>
      </div>
    </template>

    <form
      v-else-if="mode === 'create'"
      class="status-panel__form"
      novalidate
      data-part="create-status"
      @submit.prevent="create"
    >
      <UiInput
        v-model="newName"
        data-part="new-status-name"
        :label="t('config.name.label')"
        required
        :error="newNameError"
      />
      <UiSelect
        v-model="newCategory"
        data-part="new-status-category"
        :label="t('config.statuses.categoryLabel')"
        :placeholder="t('config.workflow.canvas.categoryChoose')"
        :options="categoryOptions"
      />
      <p
        v-if="categoryError"
        class="status-panel__refusal"
        role="alert"
        data-part="category-error"
      >
        {{ categoryError }}
      </p>
      <p
        v-if="createAction.error.value"
        class="status-panel__refusal"
        role="alert"
        data-part="create-error"
      >
        {{ refusal(createAction.error.value) }}
      </p>
      <div class="cfg-actions">
        <UiButton
          variant="quiet"
          data-part="close-panel"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          type="submit"
          data-part="create-submit"
          :busy="createAction.busy.value"
        >
          {{ t('config.workflow.canvas.createStatus') }}
        </UiButton>
      </div>
    </form>
  </div>
</template>

<style scoped>
.status-panel {
  display: grid;
  gap: var(--space-3);
}

.status-panel h2 {
  margin: 0;
  font-size: var(--text-md);
}

.status-panel h2:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}

.status-panel p {
  margin: 0;
}

.status-panel__facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
}

.status-panel__facts dt {
  font-weight: 600;
}

.status-panel__facts dd {
  margin: 0;
}

.status-panel__form,
.status-panel__archive {
  display: grid;
  gap: var(--space-2);
}

.status-panel__refusal {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
