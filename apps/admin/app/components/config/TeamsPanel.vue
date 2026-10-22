<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductAgent, Team } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { problemMessageKey } from '../../utils/problem';
import { UNKNOWN } from '../../utils/directory';
import { cleanName, levelValue, memberCandidates, memberViews, teamRows } from '../../utils/product-config';
import UiChip from '../ui/UiChip.vue';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The teams of the product, the members of each by name, and what a product administrator can do to them: create a team, rename it, change its level and add or remove members. The API
 * decides every rule (one help desk, a team with tickets, who is in the product); a refusal is said in words where it happened.
 */
const props = defineProps<{ productId: string; teams: readonly Team[]; agents: readonly ProductAgent[]; submit: SubmitAction }>();
const { t, te } = useI18n();

const rows = computed(() => teamRows(props.teams));
const members = (team: Team) => memberViews(team, props.agents);
const memberText = (name: string | undefined, active: boolean): string => (name === undefined ? UNKNOWN : active ? name : `${name} ${t('inbox.row.inactive')}`);

/** A refusal of an action that has no dialog (removing a member), said next to the table. */
const notice = ref<string>();
const removal = useDialogAction(props.submit);
async function removeMember(team: Team, agentId: string): Promise<void> {
  notice.value = undefined;
  const done = await removal.run({ kind: 'team.removeMember', teamId: team.id, agentId });
  if (!done) notice.value = removal.error.value;
}

// Creating a team.
const creating = ref(false);
const createAction = useDialogAction(props.submit);
const newName = ref('');
const newLevel = ref('2');
/** Set by the first attempt to send: from then on each field says what is wrong with it NOW (derived, so a message never outlives the problem nor lands under the other field). */
const createAttempted = ref(false);
const newNameError = computed(() => {
  const name = cleanName(newName.value);
  return createAttempted.value && !name.ok ? t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong') : undefined;
});
const newLevelError = computed(() => (createAttempted.value && levelValue(newLevel.value) === undefined ? t('config.teams.levelInvalid') : undefined));
function openCreate(): void {
  newName.value = '';
  newLevel.value = '2';
  createAttempted.value = false;
  createAction.reset();
  creating.value = true;
}
async function create(): Promise<void> {
  const name = cleanName(newName.value);
  createAttempted.value = true;
  const level = levelValue(newLevel.value);
  if (!name.ok || level === undefined) return;
  if (await createAction.run({ kind: 'team.create', productId: props.productId, name: name.value, level })) creating.value = false;
}

// Renaming.
const renaming = ref<Team>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(team: Team): void {
  renaming.value = team;
  renameDraft.value = team.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const team = renaming.value;
  if (team === undefined) return;
  const name = cleanName(renameDraft.value);
  if (!name.ok) return void (renameError.value = t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.name.tooLong'));
  renameError.value = undefined;
  if (name.value === team.name) return void (renaming.value = undefined); // nothing to ask
  if (await renameAction.run({ kind: 'team.rename', teamId: team.id, name: name.value })) renaming.value = undefined;
}

// Changing a level.
const levelTarget = ref<Team>();
const levelAction = useDialogAction(props.submit);
const levelDraft = ref('');
const levelFieldError = ref<string>();
function openLevel(team: Team): void {
  levelTarget.value = team;
  levelDraft.value = String(team.level);
  levelFieldError.value = undefined;
  levelAction.reset();
}
async function changeLevel(): Promise<void> {
  const team = levelTarget.value;
  if (team === undefined) return;
  const level = levelValue(levelDraft.value);
  if (level === undefined) return void (levelFieldError.value = t('config.teams.levelInvalid'));
  levelFieldError.value = undefined;
  if (await levelAction.run({ kind: 'team.level', teamId: team.id, level })) levelTarget.value = undefined;
}

// Adding a member.
const memberTarget = ref<Team>();
const memberAction = useDialogAction(props.submit);
const chosen = ref('');
const candidates = computed(() => (memberTarget.value === undefined ? [] : memberCandidates(memberTarget.value, props.agents)));
function openMember(team: Team): void {
  memberTarget.value = team;
  chosen.value = '';
  memberAction.reset();
}
async function addMember(): Promise<void> {
  const team = memberTarget.value;
  if (team === undefined || chosen.value === '') return;
  if (await memberAction.run({ kind: 'team.addMember', teamId: team.id, agentId: chosen.value })) memberTarget.value = undefined;
}
</script>

<template>
  <div class="panel">
    <ConfigPageAction>
      <UiButton
        data-part="new-team"
        @click="openCreate"
      >
        {{ t('config.teams.add') }}
      </UiButton>
    </ConfigPageAction>

    <p
      v-if="notice"
      class="panel__notice"
      role="alert"
      data-part="notice"
    >
      {{ t(problemMessageKey(notice, (key) => te(key))) }}
    </p>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      pose="at-work"
      :title="t('config.teams.empty.title')"
      :description="t('config.teams.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('config.teams.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('config.teams.columns.team') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__narrow"
          >
            {{ t('config.teams.columns.level') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('config.teams.columns.members') }}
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
          role="row"
          v-for="team in rows"
          :key="team.id"
        >
          <td role="cell" :data-label="t('config.teams.columns.team')">
            <span
              class="cfg-strong"
              data-part="name"
            >{{ team.name }}</span>
            <span
              v-if="team.helpDesk"
              class="cfg-tag"
              data-part="help-desk"
            >{{ t('config.teams.helpDesk') }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('config.teams.columns.level')"
            data-part="level"
          >
            {{ t('config.teams.level', { level: team.level }) }}
          </td>
          <td
            role="cell"
            :data-label="t('config.teams.columns.members')"
            data-part="members"
          >
            <ul
              v-if="team.memberIds.length > 0"
              class="cfg-chips"
            >
              <UiChip
                v-for="member in members(team)"
                :key="member.id"
                :remove-label="t('config.teams.removeMember', { name: member.name ?? UNKNOWN, team: team.name })"
                :disabled="removal.busy.value"
                @remove="removeMember(team, member.id)"
              >
                {{ memberText(member.name, member.active) }}
              </UiChip>
            </ul>
            <span
              v-else
              class="cfg-muted"
            >{{ t('config.teams.noMembers') }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                variant="secondary"
                data-part="add-member"
                @click="openMember(team)"
              >
                {{ t('config.teams.addMember') }}
              </UiButton>
              <UiMenu
                :label="t('config.moreActionsOf', { name: team.name })"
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
                  <div class="row-menu__items">
                    <UiButton
                      variant="quiet"
                      data-part="change-level"
                      @click="choose(() => openLevel(team))"
                    >
                      {{ t('config.teams.changeLevel') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      data-part="rename"
                      :aria-label="t('config.teams.renameOf', { team: team.name })"
                      @click="choose(() => openRename(team))"
                    >
                      {{ t('config.teams.rename') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="creating"
      :title="t('config.teams.create.title')"
      :submit-label="t('config.teams.create.submit')"
      :busy="createAction.busy.value"
      :error="createAction.error.value"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="newName"
        data-part="team-name"
        :label="t('config.name.label')"
        required
        :error="newNameError"
      />
      <UiInput
        v-model="newLevel"
        data-part="team-level"
        :label="t('config.teams.create.level')"
        :hint="t('config.teams.create.levelHint')"
        required
        :error="newLevelError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="levelTarget !== undefined"
      :title="t('config.teams.levelDialog.title', { team: levelTarget?.name ?? '' })"
      :submit-label="t('config.teams.levelDialog.submit')"
      :busy="levelAction.busy.value"
      :error="levelAction.error.value"
      @submit="changeLevel"
      @close="levelTarget = undefined"
    >
      <UiInput
        v-model="levelDraft"
        :label="t('config.teams.create.level')"
        :error="levelFieldError"
        required
      />
    </ConfigDialog>

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('config.teams.renameTitle', { team: renaming?.name ?? '' })"
      :submit-label="t('common.save')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <UiInput
        v-model="renameDraft"
        data-part="rename-name"
        :label="t('config.name.label')"
        required
        :error="renameError"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="memberTarget !== undefined"
      :title="t('config.teams.memberDialog.title', { team: memberTarget?.name ?? '' })"
      :submit-label="t('config.teams.memberDialog.submit')"
      :busy="memberAction.busy.value"
      :disabled="chosen === ''"
      :error="memberAction.error.value"
      @submit="addMember"
      @close="memberTarget = undefined"
    >
      <p
        v-if="candidates.length === 0"
        class="cfg-muted"
      >
        {{ t('config.teams.memberDialog.none') }}
      </p>
      <UiSelect
        v-else
        v-model="chosen"
        :label="t('config.teams.memberDialog.label')"
        :placeholder="t('config.teams.memberDialog.choose')"
        :options="candidates.map((agent) => ({ value: agent.id, label: agent.displayName }))"
      />
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}

/* A row keeps adding a member in sight; the rest waits behind «⋯», whose panel floats under it aligned to the end of the row. */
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

.row-menu__items {
  display: grid;
  gap: var(--space-1);
}

.row-menu__items :deep(.btn) {
  justify-content: flex-start;
  width: 100%;
}


.panel__notice {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
