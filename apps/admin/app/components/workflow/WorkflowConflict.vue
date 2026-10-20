<script setup lang="ts">
import { computed } from 'vue';
import type { Status } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import type { WorkflowStore } from '../../utils/workflow-store';
import { compareVersions, edgesOf, rebase } from '../../utils/workflow-editor';
import UiButton from '../ui/UiButton.vue';
import WorkflowGrid from './WorkflowGrid.vue';

/**
 * Someone else published while this draft was being edited. Nothing is lost and nothing is decided for the administrator: their version and the draft are shown on the same grid, a preview says
 * what moving the draft onto their version would do, and the administrator chooses to move it (and publish again) or to start over from theirs. The API stays the authority on the next publish.
 */
const props = defineProps<{ store: WorkflowStore; statuses: readonly Status[]; lookup: Lookup }>();
const { t } = useI18n();

const theirs = computed(() => props.store.state.conflict?.theirs);
const rows = computed(() => (theirs.value === undefined ? [] : compareVersions(edgesOf(theirs.value), props.store.state.draft, props.statuses)));
const preview = computed(() => (theirs.value === undefined ? undefined : rebase(props.store.state.base, props.store.state.draft, edgesOf(theirs.value))));
const name = (id: string | undefined): string => cellText(id, props.lookup.statusName(id));
</script>

<template>
  <section
    v-if="theirs"
    class="conflict"
    data-part="conflict"
    :aria-labelledby="'conflict-title'"
  >
    <div class="conflict__head">
      <h2 id="conflict-title">
        {{ t('config.workflow.conflict.title') }}
      </h2>
      <p>{{ t('config.workflow.conflict.text', { theirs: theirs.number, mine: store.state.basedOn ?? '' }) }}</p>
    </div>
    <WorkflowGrid
      :rows="rows"
      :lookup="lookup"
      :left-label="t('config.workflow.compare.theirs', { number: theirs.number })"
      :right-label="t('config.workflow.compare.draft')"
    />
    <div
      v-if="preview"
      class="conflict__preview"
      data-part="preview"
    >
      <p>{{ t('config.workflow.conflict.preview', { theirs: theirs.number, carried: preview.carried }) }}</p>
      <template v-if="preview.conflicts.length > 0">
        <p data-part="preview-conflicts">
          {{ t('config.workflow.conflict.previewConflicts', { count: preview.conflicts.length }) }}
        </p>
        <ul>
          <li
            v-for="conflict in preview.conflicts"
            :key="`${conflict.fromStatusId}>${conflict.toStatusId}`"
          >
            {{ name(conflict.fromStatusId) }} → {{ name(conflict.toStatusId) }}
          </li>
        </ul>
      </template>
    </div>
    <div class="cfg-actions conflict__actions">
      <UiButton
        variant="quiet"
        data-part="start-over"
        @click="store.startOverFromTheirs()"
      >
        {{ t('config.workflow.conflict.startOver', { theirs: theirs.number }) }}
      </UiButton>
      <UiButton
        data-part="rebase"
        @click="store.rebaseOntoTheirs()"
      >
        {{ t('config.workflow.conflict.rebase', { theirs: theirs.number }) }}
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
/* A refusal that is also a decision: the yellow warning ground and words, never color alone. */
.conflict {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.conflict__head {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.conflict__preview {
  display: grid;
  gap: var(--space-1);
  max-width: 70ch;
}

.conflict__actions {
  justify-content: flex-end;
}
</style>
