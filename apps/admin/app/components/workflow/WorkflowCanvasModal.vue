<script setup lang="ts">
import { onMounted, useId, useTemplateRef, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { WorkflowCanvasLayoutStore } from '../../composables/useWorkflowCanvasLayout';
import type { Lookup } from '../../utils/directory';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import type { CanvasEdgeStyle, CanvasPoint } from '../../utils/workflow-canvas';
import type { Edge } from '../../utils/workflow-editor';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import WorkflowCanvas from './WorkflowCanvas.vue';

/**
 * The workflow canvas in a full-screen modal (ADR-0093 §1), opened from the list, which stays the accessible editor. It is a native modal dialog: focus stays inside, Escape closes it and the
 * focus goes back to what opened it. It edits the same draft as the list, so closing it keeps every unpublished edit. The positions of the nodes are read each time it opens (another
 * administrator may have moved them) and a moved node is saved on its own at once; when the API refuses, the node goes back and a toast says why. The style of an arrow (ADR-0094) is
 * read and saved the same way, one arrow at a time. When the positions cannot be read the
 * canvas still opens, laid out automatically, and says so.
 */
const props = defineProps<{
  open: boolean;
  edges: readonly Edge[];
  statuses: readonly Status[];
  teams: readonly Team[];
  lookup: Lookup;
  flagged: ReadonlySet<string>;
  layout: WorkflowCanvasLayoutStore;
  productId: string;
  defaultNewStatusId: string;
  submit: SubmitAction;
}>();
const emit = defineEmits<{ close: []; save: [edge: Edge]; remove: [fromStatusId: string, toStatusId: string] }>();
const { t, te } = useI18n();
const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
let opener: Element | null = null;

function sync(): void {
  const element = dialog.value;
  if (element === null) return;
  if (props.open && !element.open) {
    opener = document.activeElement;
    element.showModal();
    void props.layout.load();
  } else if (!props.open && element.open) {
    element.close();
    if (opener instanceof HTMLElement) opener.focus();
    opener = null;
  }
}
onMounted(sync);
watch(() => props.open, sync);

async function place(statusId: string, point: CanvasPoint): Promise<void> {
  const outcome = await props.layout.place(statusId, point);
  if (!outcome.ok) pushToast({ kind: 'error', message: t('config.workflow.canvas.placeFailed', { reason: t(problemMessageKey(outcome.code, (key) => te(key))) }) });
}

/** ADR-0094: one arrow restyled is saved on its own; a refusal puts it back and says why. */
async function style(fromStatusId: string, toStatusId: string, value: CanvasEdgeStyle): Promise<void> {
  const outcome = await props.layout.styleEdge(fromStatusId, toStatusId, value);
  if (!outcome.ok) pushToast({ kind: 'error', message: t('config.workflow.canvas.styleFailed', { reason: t(problemMessageKey(outcome.code, (key) => te(key))) }) });
}
</script>

<template>
  <dialog
    ref="dialog"
    class="canvas-modal"
    data-part="canvas-modal"
    :aria-labelledby="`${id}-title`"
    @cancel.prevent="emit('close')"
    @close="props.open && emit('close')"
  >
    <div class="canvas-modal__head">
      <h2 :id="`${id}-title`">
        {{ t('config.workflow.canvas.title') }}
      </h2>
      <p class="cfg-muted canvas-modal__hint">
        {{ t('config.workflow.canvas.hint') }}
      </p>
      <button
        class="canvas-modal__close"
        type="button"
        data-part="close-canvas"
        :aria-label="t('config.workflow.canvas.close')"
        @click="emit('close')"
      >
        <UiIcon name="x" />
      </button>
    </div>
    <div
      v-if="open"
      class="canvas-modal__body"
    >
      <UiState
        v-if="layout.state.status === 'idle' || layout.state.status === 'loading'"
        kind="loading"
        :title="t('config.loading')"
      />
      <template v-else>
        <p
          v-if="layout.state.status === 'error'"
          class="canvas-modal__notice"
          role="status"
          data-part="layout-unavailable"
        >
          {{ t('config.workflow.canvas.layoutUnavailable') }}
          <UiButton
            variant="quiet"
            data-part="layout-retry"
            @click="layout.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </p>
        <WorkflowCanvas
          :edges="edges"
          :statuses="statuses"
          :teams="teams"
          :lookup="lookup"
          :flagged="flagged"
          :positions="layout.state.positions"
          :styles="layout.state.styles"
          :product-id="productId"
          :default-new-status-id="defaultNewStatusId"
          :submit="submit"
          @save="(edge) => emit('save', edge)"
          @remove="(from, to) => emit('remove', from, to)"
          @place="place"
          @style="style"
        />
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.canvas-modal {
  width: 100vw;
  max-width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  margin: 0;
  padding: 0;
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 0;
}

.canvas-modal[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
}

.canvas-modal::backdrop {
  background: var(--color-scrim, color-mix(in srgb, CanvasText 50%, transparent));
}

.canvas-modal__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.canvas-modal__head h2 {
  margin: 0;
  font-size: var(--text-md);
}

.canvas-modal__hint {
  flex: 1 1 20rem;
  margin: 0;
  font-size: var(--text-sm);
}

.canvas-modal__close {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  margin-inline-start: auto;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.canvas-modal__close:focus-visible {
  outline: var(--focus-ring);
}

.canvas-modal__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
  padding: var(--space-4);
  overflow: auto;
}

.canvas-modal__body > .canvas {
  flex: 1 1 auto;
  min-height: 0;
}

.canvas-modal__notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
