<script setup lang="ts">
import { computed, useId } from 'vue';
import type { LinearCommentMode, LinearProject, LinearTeam } from '@tasuke/sdk';
import type { LinearLinkDraft } from '../../utils/linear';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiSwitch from '../ui/UiSwitch.vue';

/**
 * The «Sincronización» tab of a product's Linear link (ADR-0124 §1, §3, §4), presentational: the team and the optional project, what a comment written in Linear becomes (a fieldset of two
 * radios) and what goes from Tasuke to Linear (two switches, off by default). It edits a draft through `update` and asks the page to save with `save`; the page sends the status tables as
 * they were saved.
 */
const props = defineProps<{
  draft: LinearLinkDraft;
  teams: readonly LinearTeam[];
  projects: readonly LinearProject[];
  productName: string;
  /** The saved team, to say that a new one empties the status tables. */
  savedTeamId: string | undefined;
  busy: boolean;
}>();
const emit = defineEmits<{ update: [draft: LinearLinkDraft]; save: [] }>();
const { t } = useI18n();
const modeName = `linear-comment-mode-${useId()}`;

const change = (patch: Partial<LinearLinkDraft>): void => emit('update', { ...props.draft, ...patch });
const teamOptions = computed(() => props.teams.map((team) => ({ value: team.id, label: `${team.name} (${team.key})` })));
const projectOptions = computed(() => props.projects.map((project) => ({ value: project.id, label: project.name })));
const MODES: readonly LinearCommentMode[] = ['INTERNAL_NOTE', 'PUBLIC_REPLY'];
const modeWords: Readonly<Record<LinearCommentMode, { label: string; hint: string }>> = {
  INTERNAL_NOTE: { label: 'linear.sync.internalNote', hint: 'linear.sync.internalNoteHint' },
  PUBLIC_REPLY: { label: 'linear.sync.publicReply', hint: 'linear.sync.publicReplyHint' },
};
const teamChanged = computed(() => props.savedTeamId !== undefined && props.draft.teamId !== props.savedTeamId);
</script>

<template>
  <form
    class="linear-sync"
    novalidate
    @submit.prevent="emit('save')"
  >
    <section
      class="linear-sync__group"
      aria-labelledby="linear-destination"
    >
      <h2 id="linear-destination">
        {{ t('linear.sync.destination') }}
      </h2>
      <div class="linear-sync__fields">
        <UiSelect
          data-part="linear-team"
          :label="t('linear.sync.team')"
          :model-value="draft.teamId"
          :options="teamOptions"
          :placeholder="draft.teamId === '' ? t('linear.sync.teamPlaceholder') : undefined"
          @update:model-value="(teamId) => change({ teamId, projectId: '' })"
        />
        <UiSelect
          data-part="linear-project"
          :label="t('linear.sync.project')"
          :model-value="draft.projectId"
          :options="projectOptions"
          :placeholder="t('linear.sync.noProject')"
          :disabled="draft.teamId === ''"
          @update:model-value="(projectId) => change({ projectId })"
        />
      </div>
      <p class="linear-sync__line">
        {{ t('linear.sync.onlyNew') }}
      </p>
      <UiNotice
        v-if="teamChanged"
        tone="warning"
        compact
        data-part="linear-team-change"
      >
        {{ t('linear.sync.teamChange') }}
      </UiNotice>
    </section>

    <section
      class="linear-sync__group"
      aria-labelledby="linear-comments"
    >
      <h2 id="linear-comments">
        {{ t('linear.sync.commentsTitle') }}
      </h2>
      <fieldset
        class="linear-sync__modes"
        data-part="linear-comment-mode"
      >
        <legend>{{ t('linear.sync.commentsLegend') }}</legend>
        <label
          v-for="mode in MODES"
          :key="mode"
          class="linear-sync__mode"
        >
          <input
            type="radio"
            :name="modeName"
            :value="mode"
            :checked="draft.commentMode === mode"
            @change="change({ commentMode: mode })"
          >
          <span class="linear-sync__mode-text">
            <strong>{{ t(modeWords[mode].label) }}</strong>
            <span class="linear-sync__hint">{{ t(modeWords[mode].hint, { product: productName }) }}</span>
          </span>
        </label>
      </fieldset>
      <p class="linear-sync__line">
        {{ t('linear.sync.authors') }}
      </p>
    </section>

    <section
      class="linear-sync__group"
      aria-labelledby="linear-outgoing"
      data-part="linear-content"
    >
      <h2 id="linear-outgoing">
        {{ t('linear.sync.outgoingTitle') }}
      </h2>
      <p class="linear-sync__line">
        {{ t('linear.sync.outgoingText') }}
      </p>
      <UiSwitch
        :label="t('linear.sync.publicMessages')"
        :hint="t('linear.sync.publicMessagesHint')"
        :model-value="draft.publicMessages"
        @update:model-value="(publicMessages) => change({ publicMessages })"
      />
      <UiSwitch
        :label="t('linear.sync.internalNotes')"
        :hint="t('linear.sync.internalNotesHint')"
        :model-value="draft.internalNotes"
        @update:model-value="(internalNotes) => change({ internalNotes })"
      />
      <UiNotice
        tone="info"
        compact
      >
        {{ t('linear.sync.attachments') }}
      </UiNotice>
    </section>

    <div class="cfg-card__foot">
      <UiButton
        type="submit"
        data-part="linear-save-sync"
        :busy="busy"
        :disabled="draft.teamId === ''"
      >
        {{ t('linear.sync.save') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
.linear-sync {
  display: grid;
  gap: var(--space-5);
}

.linear-sync__group {
  display: grid;
  gap: var(--space-3);
}

.linear-sync__group h2 {
  margin: 0;
  font-size: var(--text-md);
}

.linear-sync__line {
  margin: 0;
  color: var(--color-ink-muted);
}

.linear-sync__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--space-3);
}

.linear-sync__modes {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  border: 0;
}

.linear-sync__modes legend {
  padding: 0;
  margin-bottom: var(--space-2);
  font-weight: 600;
}

.linear-sync__mode {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  min-height: var(--tap);
  padding: var(--space-3);
  cursor: pointer;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.linear-sync__mode:has(input:checked) {
  border-color: var(--color-focus);
  box-shadow: inset 0 0 0 1px var(--color-focus);
}

.linear-sync__mode input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin-top: 0.125rem;
}

.linear-sync__mode input:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.linear-sync__mode-text {
  display: grid;
  gap: var(--space-1);
}

.linear-sync__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
