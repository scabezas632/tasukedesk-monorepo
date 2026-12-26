<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { WorkflowCanvasLayoutStore } from '../../composables/useWorkflowCanvasLayout';
import type { Lookup } from '../../utils/directory';
import { problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import type { CanvasEdgeStyle, CanvasPoint } from '../../utils/workflow-canvas';
import type { Edge } from '../../utils/workflow-editor';
import UiButton from '../ui/UiButton.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import WorkflowCanvas from './WorkflowCanvas.vue';

/**
 * The workflow canvas in a full-screen modal (ADR-0093 §1), opened from the list, which stays the accessible editor. It is a native modal dialog: focus stays inside, Escape closes it and the
 * focus goes back to what opened it. It edits the same draft as the list, so closing it keeps every unpublished edit. The positions of the nodes are read each time it opens (another
 * administrator may have moved them) and a moved node is saved on its own at once; when the API refuses, the node goes back and a toast says why. The style of an arrow (ADR-0094) is
 * read and saved the same way, one arrow at a time. When the positions cannot be read the
 * canvas still opens, laid out automatically, and says so. ADR-0099 §1: the top bar says what the draft is based on and how much of it waits to be published, and that a moved status is already
 * saved. «Review and publish» closes the canvas towards the pending changes of the list: there is no second way to publish, and the problems and the version conflict stay there.
 */
const props = defineProps<{
  open: boolean;
  edges: readonly Edge[];
  statuses: readonly Status[];
  teams: readonly Team[];
  lookup: Lookup;
  flagged: ReadonlySet<string>;
  unpublished: ReadonlySet<string>;
  /** The version the draft starts from; `undefined` while the product has none. */
  basedOn: number | undefined;
  /** How many changes of the draft wait to be published. */
  changes: number;
  layout: WorkflowCanvasLayoutStore;
  productId: string;
  defaultNewStatusId: string;
  submit: SubmitAction;
}>();
const emit = defineEmits<{ close: []; review: []; save: [edge: Edge]; remove: [fromStatusId: string, toStatusId: string] }>();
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

/** As in `UiDialog`: `close` comes a frame late, when the canvas may be open again. */
function closed(): void {
  if (props.open && dialog.value?.open === false) emit('close');
}

/** A moved status changes no count, so the bar says it is saved already; until the draft changes or the canvas closes, when the words would be about something past. */
const placed = ref(false);
watch(() => [props.changes, props.open], () => void (placed.value = false));

async function place(statusId: string, point: CanvasPoint): Promise<void> {
  const outcome = await props.layout.place(statusId, point);
  placed.value = outcome.ok;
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
    @close="closed"
  >
    <div class="canvas-modal__head">
      <h2 :id="`${id}-title`">
        {{ t('config.workflow.canvas.title') }}
      </h2>
      <p
        class="canvas-modal__draft"
        role="status"
      >
        <span
          v-if="basedOn !== undefined"
          class="canvas-modal__based-on"
          data-part="canvas-based-on"
        >{{ t('config.workflow.canvas.basedOn', { number: basedOn }) }}</span>
        <span
          class="canvas-modal__changes"
          data-part="canvas-changes"
        >{{ t('config.workflow.editor.changes', { count: changes }, changes) }}</span>
        <span
          v-if="placed"
          data-part="canvas-placed"
        >{{ t('config.workflow.canvas.placed') }}</span>
      </p>
      <span
        class="canvas-modal__help"
        data-part="canvas-help"
      >
        <UiFieldHelp
          :label="t('config.workflow.canvas.howTo')"
          :text="t('config.workflow.canvas.hint')"
          word
        />
      </span>
      <UiButton
        class="canvas-modal__review"
        data-part="review"
        :aria-label="t('config.workflow.canvas.review')"
        :disabled="changes === 0"
        @click="emit('review')"
      >
        <span class="canvas-modal__wide">{{ t('config.workflow.canvas.review') }}</span>
        <span class="canvas-modal__narrow">{{ t('config.workflow.canvas.reviewShort') }}</span>
      </UiButton>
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
          :unpublished="unpublished"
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
  gap: var(--space-1) var(--space-3);
  padding: var(--space-2) var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.canvas-modal__head h2 {
  margin: 0;
  font-size: var(--text-md);
}

.canvas-modal__draft {
  display: flex;
  flex: 1 1 16rem;
  flex-wrap: wrap;
  gap: 0 var(--space-4);
  margin: 0;
  overflow: hidden; /* clips the dot of a part that starts a line */
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.canvas-modal__draft > span {
  position: relative;
}

/* The parts of the sentence are told apart by a middle dot, drawn so the live region reads words only. In the gap before each part: a part that wraps to a new line leaves its dot outside the box. */
.canvas-modal__draft > span::before {
  content: '·';
  position: absolute;
  inset-inline-start: calc(var(--space-2) * -1.25);
}

.canvas-modal__changes {
  font-weight: 700;
  color: var(--color-ink);
}

.canvas-modal__narrow {
  display: none;
}

.canvas-modal__help {
  display: contents;
}

.canvas-modal__close {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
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

/* On a phone the bar takes two rows: the title with the help and the close, then what is unpublished with its action. The canvas keeps the rest of the screen (ADR-0099 §7). */
@media (max-width: 47.99rem) {
  .canvas-modal__head {
    gap: 0 var(--space-1);
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
  }

  .canvas-modal__head h2 {
    flex: 1 1 0;
    order: -3;
  }

  .canvas-modal__help :deep(.help__button) {
    order: -2;
  }

  .canvas-modal__close {
    order: -1;
  }

  .canvas-modal__draft {
    flex: 1 1 calc(100% - 7rem);
  }

  .canvas-modal__based-on {
    display: none;
  }

  .canvas-modal__wide {
    display: none;
  }

  .canvas-modal__narrow {
    display: inline;
  }

  .canvas-modal__body {
    gap: var(--space-2);
    padding: var(--space-2);
  }
}
</style>
