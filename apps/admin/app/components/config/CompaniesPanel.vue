<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Company } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanCompanyName, searchCompanies } from '../../utils/companies';
import UiChip from '../ui/UiChip.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The registry of companies, read by every agent with a role (ADR-0038). Who keeps it (the platform admin, ADR-0032) can also create a company here; renaming it and its e-mail domains are
 * on the page of each company («Configuración», `CompanySettings`). For everyone else it is a list to read. The panel offers what the agent may do and the API decides.
 */
const props = defineProps<{ companies: readonly Company[]; canManage: boolean; submit: SubmitAction }>();
const { t } = useI18n();

const query = ref('');
const rows = computed(() => searchCompanies(props.companies, query.value));

// Creating.
const creating = ref(false);
const createAction = useDialogAction(props.submit);
const newName = ref('');
const createError = ref<string>();
function openCreate(): void {
  newName.value = '';
  createError.value = undefined;
  createAction.reset();
  creating.value = true;
}
async function create(): Promise<void> {
  const name = cleanCompanyName(newName.value);
  if (!name.ok) return void (createError.value = t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.companies.nameTooLong'));
  createError.value = undefined;
  if (await createAction.run({ kind: 'company.create', name: name.value })) creating.value = false;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <UiInput
        v-if="companies.length > 0"
        v-model="query"
        class="panel__search"
        data-part="search"
        type="search"
        :label="t('config.companies.search')"
      />
      <ConfigPageAction>
        <UiButton
          v-if="canManage"
          data-part="new-company"
          @click="openCreate"
        >
          {{ t('config.companies.add') }}
        </UiButton>
      </ConfigPageAction>
    </div>
    <p
      v-if="!canManage"
      class="cfg-muted"
      data-part="read-only"
    >
      {{ t('config.companies.readOnly') }}
    </p>

    <UiState
      v-if="companies.length === 0"
      kind="empty"
      :title="t('config.companies.empty.title')"
      :description="canManage ? t('config.companies.empty.textAdmin') : t('config.companies.empty.text')"
    />
    <UiState
      v-else-if="rows.length === 0"
      kind="empty"
      :title="t('config.companies.noMatch.title')"
      :description="t('config.companies.noMatch.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('config.companies.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('config.companies.columns.company') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('config.companies.columns.domains') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="company in rows"
          :key="company.id"
          role="row"
        >
          <td
            role="cell"
            :data-label="t('config.companies.columns.company')"
          >
            <NuxtLink
              class="cfg-strong name"
              data-part="name"
              :to="`/companies/${company.id}`"
            >
              {{ company.name }}
            </NuxtLink>
          </td>
          <td
            role="cell"
            :data-label="t('config.companies.columns.domains')"
          >
            <ul
              v-if="company.domains.length > 0"
              class="cfg-chips"
            >
              <UiChip
                v-for="domain in company.domains"
                :key="domain"
                data-part="domain"
              >
                {{ domain }}
              </UiChip>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-domains"
            >{{ t('config.companies.noDomains') }}</span>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="creating"
      :title="t('config.companies.createTitle')"
      :submit-label="t('config.companies.createSubmit')"
      :busy="createAction.busy.value"
      :error="createAction.error.value"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="newName"
        :label="t('config.name.label')"
        required
        :error="createError"
      />
    </ConfigDialog>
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
  align-items: end;
  justify-content: space-between;
  gap: var(--space-3);
}

.panel__search {
  flex: 1 1 16rem;
  max-width: 28rem;
}

.name {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  color: var(--color-action-text);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

</style>
