<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { CreateSlaPolicyRequest, SlaPolicy } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { MAX_POLICIES, canAddPolicy } from '../../../utils/sla-policies';
import type { PolicyOutcome } from '../../../utils/sla-policies';
import UiButton from '../../ui/UiButton.vue';
import UiNotice from '../../ui/UiNotice.vue';
import ConfigDialog from '../ConfigDialog.vue';
import SlaPolicyEditor from './SlaPolicyEditor.vue';
import SlaTargetsSummary from './SlaTargetsSummary.vue';

export interface SlaPolicyActions {
  create: (request: CreateSlaPolicyRequest) => Promise<PolicyOutcome>;
  update: (policyId: string, request: CreateSlaPolicyRequest) => Promise<PolicyOutcome>;
  remove: (policyId: string) => Promise<PolicyOutcome>;
  setDefault: (policyId: string) => Promise<PolicyOutcome>;
}

/**
 * The «Políticas» tab (ADR-0060 §1, §6, §8): the policies of the product with their targets in words and the default one said as such. The PRODUCT_ADMIN creates one (up
 * to 20) from the targets of the default one, edits any, marks another as the default and deletes any but the default, after being told that its companies get the default
 * one. A member who does not administer the product reads them. What the API refuses is said where it happened.
 */
const props = withDefaults(defineProps<{ policies: readonly SlaPolicy[]; defaultPolicyId: string; readOnly: boolean; actions: SlaPolicyActions; measureFirstResponse?: boolean }>(), { measureFirstResponse: true });
const { t, te } = useI18n();
const id = useId();

const defaultPolicy = computed(() => props.policies.find((policy) => policy.id === props.defaultPolicyId) ?? props.policies[0]);
const isDefault = (policy: SlaPolicy): boolean => policy.id === props.defaultPolicyId;
const addable = computed(() => canAddPolicy(props.policies));

/** The policy being created (`new`) or edited: its form replaces the list until it is saved or cancelled. */
const editing = ref<{ kind: 'new' } | { kind: 'edit'; policy: SlaPolicy }>();
const save = (request: CreateSlaPolicyRequest): Promise<PolicyOutcome> => {
  const current = editing.value;
  return current?.kind === 'edit' ? props.actions.update(current.policy.id, request) : props.actions.create(request);
};

/** A refusal of an action taken from the list (marking the default), said next to it. */
const notice = ref<string>();
const busy = ref(false);
async function makeDefault(policy: SlaPolicy): Promise<void> {
  if (busy.value) return;
  notice.value = undefined;
  busy.value = true;
  try {
    const outcome = await props.actions.setDefault(policy.id);
    if (!outcome.ok) notice.value = outcome.code;
  } catch (failure) {
    // A call that rejects (the network, an error the action did not map) is said like a refusal, by its code or as UNKNOWN.
    notice.value = problemCode(failure);
  } finally {
    busy.value = false;
  }
}

/** The policy waiting for the administrator to confirm its deletion, and the refusal of the API, said in the dialog. */
const pendingDelete = ref<SlaPolicy>();
const deleteError = ref<string>();
function askDelete(policy: SlaPolicy): void {
  notice.value = undefined;
  deleteError.value = undefined;
  pendingDelete.value = policy;
}
async function confirmDelete(): Promise<void> {
  const policy = pendingDelete.value;
  if (policy === undefined || busy.value) return;
  busy.value = true;
  try {
    const outcome = await props.actions.remove(policy.id);
    if (outcome.ok) pendingDelete.value = undefined;
    else deleteError.value = outcome.code;
  } catch (failure) {
    deleteError.value = problemCode(failure);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="policies"
    :aria-labelledby="`${id}-title`"
  >
    <SlaPolicyEditor
      v-if="editing !== undefined && !readOnly && defaultPolicy"
      :policy="editing.kind === 'edit' ? editing.policy : undefined"
      :defaults="defaultPolicy"
      :measure-first-response="measureFirstResponse"
      :save="save"
      @done="editing = undefined"
      @cancel="editing = undefined"
    />
    <template v-else>
      <header class="policies__head">
        <h2
          :id="`${id}-title`"
          class="policies__title"
        >
          {{ t('config.sla.policies.title') }}
        </h2>
        <p class="policies__note">
          {{ t('config.sla.policies.description') }}
        </p>
        <p
          class="policies__note"
          data-part="sla-policy-notice"
        >
          {{ t('config.sla.policies.notice') }}
        </p>
        <div class="policies__bar">
          <p
            class="policies__count"
            data-part="sla-policy-count"
          >
            {{ t('config.sla.policies.count', { count: policies.length, max: MAX_POLICIES }) }}
          </p>
          <UiButton
            v-if="!readOnly"
            variant="secondary"
            data-part="sla-policy-add"
            :blocked="!addable"
            :blocked-reason="addable ? undefined : t('config.sla.policies.limitReached', { max: MAX_POLICIES })"
            @click="editing = { kind: 'new' }"
          >
            {{ t('config.sla.policies.add') }}
          </UiButton>
        </div>
        <UiNotice
          v-if="notice"
          tone="error"
          data-part="sla-policies-error"
        >
          {{ t(problemMessageKey(notice, (key) => te(key))) }}
        </UiNotice>
      </header>

      <ul
        class="policies__list"
        data-part="sla-policy-list"
      >
        <li
          v-for="policy in policies"
          :key="policy.id"
          class="policies__item"
          data-part="sla-policy"
          :data-policy-id="policy.id"
        >
          <div class="policies__item-head">
            <div class="policies__label">
              <h3 class="policies__name">
                {{ policy.name }}
              </h3>
              <span
                v-if="isDefault(policy)"
                class="cfg-tag"
                data-part="sla-policy-default"
              >{{ t('config.sla.policies.default') }}</span>
            </div>
            <div
              v-if="!readOnly"
              class="policies__actions"
            >
              <UiButton
                variant="quiet"
                :aria-label="t('config.sla.policies.editOf', { name: policy.name })"
                @click="editing = { kind: 'edit', policy }"
              >
                {{ t('config.sla.policies.edit') }}
              </UiButton>
              <template v-if="!isDefault(policy)">
                <UiButton
                  variant="quiet"
                  :busy="busy"
                  :aria-label="t('config.sla.policies.makeDefaultOf', { name: policy.name })"
                  @click="makeDefault(policy)"
                >
                  {{ t('config.sla.policies.makeDefault') }}
                </UiButton>
                <UiButton
                  variant="quiet"
                  :aria-label="t('config.sla.policies.removeOf', { name: policy.name })"
                  @click="askDelete(policy)"
                >
                  {{ t('config.sla.policies.remove') }}
                </UiButton>
              </template>
            </div>
          </div>
          <details class="policies__targets">
            <summary>{{ t('config.sla.policies.showTargets') }}</summary>
            <SlaTargetsSummary
              :targets="policy"
              :measure-first-response="measureFirstResponse"
            />
          </details>
        </li>
      </ul>
    </template>

    <ConfigDialog
      v-if="!readOnly"
      :open="pendingDelete !== undefined"
      :title="t('config.sla.policies.delete.title', { name: pendingDelete?.name ?? '' })"
      :submit-label="t('config.sla.policies.delete.confirm')"
      :busy="busy"
      :error="deleteError"
      @submit="confirmDelete"
      @close="pendingDelete = undefined"
    >
      <div
        v-if="pendingDelete !== undefined"
        class="policies__delete"
        data-part="sla-policy-delete-dialog"
      >
        <p>{{ t('config.sla.policies.delete.companies', { name: defaultPolicy?.name ?? '' }) }}</p>
        <p>{{ t('config.sla.policies.delete.notRetroactive') }}</p>
      </div>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.policies {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.policies__head {
  display: grid;
  gap: var(--space-2);
}

.policies__title {
  margin: 0;
  font-size: var(--text-lg);
}

.policies__note {
  max-width: 70ch;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.policies__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
}

.policies__count {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.policies__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.policies__item {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.policies__item-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.policies__label {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
}

.policies__label .cfg-tag {
  margin-inline-start: 0;
}

.policies__name {
  margin: 0;
  font-size: var(--text-base);
  overflow-wrap: anywhere;
}

.policies__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.policies__targets summary {
  min-height: var(--tap);
  display: flex;
  align-items: center;
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}

.policies__delete p {
  margin: 0 0 var(--space-2);
}
</style>
