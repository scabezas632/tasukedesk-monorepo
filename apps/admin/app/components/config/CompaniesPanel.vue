<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Company } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanCompanyName, cleanDomain, searchCompanies } from '../../utils/companies';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The registry of companies, read by every agent with a role (ADR-0038). Who keeps it (the platform admin, ADR-0032) can also create a company, rename it, add the e-mail domains whose
 * customers belong to it; for everyone else it is a list to read. The panel offers what the agent may do and the API decides.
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

// Renaming.
const renaming = ref<Company>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(company: Company): void {
  renaming.value = company;
  renameDraft.value = company.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const company = renaming.value;
  if (company === undefined) return;
  const name = cleanCompanyName(renameDraft.value);
  if (!name.ok) return void (renameError.value = t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.companies.nameTooLong'));
  renameError.value = undefined;
  if (name.value === company.name || (await renameAction.run({ kind: 'company.rename', companyId: company.id, name: name.value }))) renaming.value = undefined;
}

// Removing a domain: confirmed first, because the domain stops finding the company for new addresses (the customers already in the company stay in it).
const removing = ref<{ readonly company: Company; readonly domain: string }>();
const removeAction = useDialogAction(props.submit);
function openRemoveDomain(company: Company, domain: string): void {
  removing.value = { company, domain };
  removeAction.reset();
}
async function removeDomain(): Promise<void> {
  const target = removing.value;
  if (target === undefined) return;
  if (await removeAction.run({ kind: 'company.removeDomain', companyId: target.company.id, domain: target.domain })) removing.value = undefined;
}

// Adding a domain.
const adding = ref<Company>();
const domainAction = useDialogAction(props.submit);
const domainDraft = ref('');
const domainError = ref<string>();
function openDomain(company: Company): void {
  adding.value = company;
  domainDraft.value = '';
  domainError.value = undefined;
  domainAction.reset();
}
async function addDomain(): Promise<void> {
  const company = adding.value;
  if (company === undefined) return;
  const domain = cleanDomain(domainDraft.value);
  if (!domain.ok) return void (domainError.value = t(domain.reason === 'EMPTY' ? 'config.companies.domainEmpty' : 'config.companies.domainTooLong'));
  domainError.value = undefined;
  if (await domainAction.run({ kind: 'company.addDomain', companyId: company.id, domain: domain.value })) adding.value = undefined;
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
      <UiButton
        v-if="canManage"
        data-part="new-company"
        @click="openCreate"
      >
        {{ t('config.companies.add') }}
      </UiButton>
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
          <th
            v-if="canManage"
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
              <li
                v-for="domain in company.domains"
                :key="domain"
                class="cfg-chip domain"
                data-part="domain"
              >
                <span>{{ domain }}</span>
                <button
                  v-if="canManage"
                  class="cfg-chip__remove"
                  type="button"
                  data-part="remove-domain"
                  :aria-label="t('config.companies.removeDomainOf', { domain, company: company.name })"
                  @click="openRemoveDomain(company, domain)"
                >
                  <UiIcon
                    name="x"
                    :size="14"
                  />
                </button>
              </li>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-domains"
            >{{ t('config.companies.noDomains') }}</span>
          </td>
          <td
            v-if="canManage"
            role="cell"
            :data-label="t('config.actions')"
          >
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="rename"
                :aria-label="t('config.companies.renameOf', { company: company.name })"
                @click="openRename(company)"
              >
                {{ t('config.companies.rename') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="add-domain"
                :aria-label="t('config.companies.addDomainOf', { company: company.name })"
                @click="openDomain(company)"
              >
                {{ t('config.companies.addDomain') }}
              </UiButton>
            </div>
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
        :maxlength="200"
        required
        :error="createError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('config.companies.renameTitle', { company: renaming?.name ?? '' })"
      :submit-label="t('config.companies.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <UiInput
        v-model="renameDraft"
        :label="t('config.name.label')"
        :maxlength="200"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="removing !== undefined"
      :title="t('config.companies.removeDomainTitle', { domain: removing?.domain ?? '' })"
      :submit-label="t('config.companies.removeDomainSubmit')"
      :busy="removeAction.busy.value"
      :error="removeAction.error.value"
      @submit="removeDomain"
      @close="removing = undefined"
    >
      <p>{{ t('config.companies.removeDomainText', { domain: removing?.domain ?? '', company: removing?.company.name ?? '' }) }}</p>
    </ConfigDialog>

    <ConfigDialog
      :open="adding !== undefined"
      :title="t('config.companies.domainTitle', { company: adding?.name ?? '' })"
      :submit-label="t('config.companies.domainSubmit')"
      :busy="domainAction.busy.value"
      :error="domainAction.error.value"
      @submit="addDomain"
      @close="adding = undefined"
    >
      <UiInput
        v-model="domainDraft"
        :label="t('config.companies.domainLabel')"
        :hint="t('config.companies.domainHint')"
        :maxlength="512"
        required
        :error="domainError"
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
  color: var(--color-action);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.domain {
  padding: 0 0 0 var(--space-2);
}
</style>
