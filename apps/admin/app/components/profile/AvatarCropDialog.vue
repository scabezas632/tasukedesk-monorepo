<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import { AVATAR_TYPES, cropAction, cropOf, moveCrop, outputSide, precheckFile, precheckImage, sourceRect, zoomCrop, zoomOf } from '../../utils/avatar-crop';
import type { Crop, Dimensions } from '../../utils/avatar-crop';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
type Rect = ReturnType<typeof sourceRect>;

/**
 * ADR-0102 §2.1, §2.8 and DESIGN.md, «Avatar crop»: the agent picks or drops an image, frames a square of it and saves it; the browser sends the square already cut (at most
 * 512 px) and the API checks and re-encodes it. The crop is one focusable, named stage: the arrows move the image (with Shift, larger steps), `+` and `-` zoom, Enter saves.
 * «Acercar» and «Alejar» do the same with the pointer, which can also drag the image. A polite live region says the zoom and when the image reaches its edge; a refusal, the
 * browser's or the server's, is said in words and keeps the dialog open. `readImage` and `encode` are the browser's by default (tests give their own).
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    name: string;
    save: (image: Blob) => Promise<Outcome>;
    readImage?: (url: string) => Promise<Dimensions>;
    encode?: (url: string, rect: Rect, side: number) => Promise<Blob>;
  }>(),
  { readImage: readWithBrowser, encode: encodeWithCanvas },
);
const emit = defineEmits<{ close: [] }>();
const { t, te, locale } = useI18n();
const id = useId();

const input = useTemplateRef<HTMLInputElement>('input');
const url = ref<string | undefined>();
const image = ref<Dimensions | undefined>();
const crop = ref<Crop | undefined>();
const refusal = ref<string | undefined>();
const live = ref('');
const saving = ref(false);
const dragging = ref<{ x: number; y: number } | undefined>();

const rect = computed(() => (crop.value === undefined || image.value === undefined ? undefined : sourceRect(crop.value, image.value)));
/** The image placed under the square frame, in shares of the frame: what the stage and the preview both draw. */
const placement = computed(() => {
  if (rect.value === undefined || image.value === undefined) return undefined;
  const { x, y, side } = rect.value;
  return { width: `${String((image.value.width / side) * 100)}%`, left: `${String((-x / side) * 100)}%`, top: `${String((-y / side) * 100)}%` };
});
const refusalText = computed(() => {
  if (refusal.value === undefined) return undefined;
  const key = `profile.identity.refused.${refusal.value}`;
  return te(key) ? t(key) : t('profile.identity.refused.other');
});

/** The newest pick: an older one read after it (or after the dialog closed) is let go, so two quick picks never show the first. */
let picks = 0;

function forget(): void {
  if (url.value !== undefined) URL.revokeObjectURL?.(url.value);
  url.value = undefined;
  image.value = undefined;
  crop.value = undefined;
  live.value = '';
}
watch(
  () => props.open,
  (open) => {
    if (!open) {
      picks += 1;
      forget();
      refusal.value = undefined;
    }
  },
);
onBeforeUnmount(() => {
  picks += 1;
  forget();
});

async function take(file: File | undefined): Promise<void> {
  if (file === undefined) return;
  const mine = ++picks;
  refusal.value = precheckFile(file);
  if (refusal.value !== undefined) return;
  forget();
  const address = URL.createObjectURL(file);
  try {
    const dimensions = await props.readImage(address);
    if (mine !== picks) {
      URL.revokeObjectURL?.(address);
      return;
    }
    refusal.value = precheckImage(dimensions);
    if (refusal.value !== undefined) {
      URL.revokeObjectURL?.(address);
      return;
    }
    url.value = address;
    image.value = dimensions;
    crop.value = cropOf(dimensions);
  } catch {
    URL.revokeObjectURL?.(address);
    if (mine === picks) refusal.value = 'INVALID_AVATAR_IMAGE';
  }
}

const zoomWords = (value: Crop, of: Dimensions): string => t('profile.cropper.zoomed', { zoom: new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(zoomOf(value, of)) });

/** `move` is a key's (it says when the image reached its edge, so a key that moves nothing is not silent); `drag` is the pointer's, which says nothing. */
function apply(next: (current: Crop, of: Dimensions) => Crop, say: 'zoom' | 'move' | 'drag'): void {
  if (crop.value === undefined || image.value === undefined) return;
  const before = crop.value;
  const after = next(before, image.value);
  crop.value = after;
  if (say === 'zoom') live.value = zoomWords(after, image.value);
  else if (say === 'move' && after.cx === before.cx && after.cy === before.cy) live.value = t('profile.cropper.edge');
}
const zoom = (factor: number): void => apply((current, of) => zoomCrop(current, of, factor), 'zoom');

async function confirm(): Promise<void> {
  if (url.value === undefined || rect.value === undefined || saving.value) return;
  saving.value = true;
  refusal.value = undefined;
  try {
    const blob = await props.encode(url.value, rect.value, outputSide(rect.value));
    const done = await props.save(blob);
    if (done.ok) emit('close');
    else refusal.value = done.code;
  } catch {
    refusal.value = 'INVALID_AVATAR_IMAGE';
  } finally {
    saving.value = false;
  }
}

function onKey(event: KeyboardEvent): void {
  const action = cropAction(event.key, event.shiftKey);
  if (action === undefined) return;
  event.preventDefault();
  if (action.kind === 'confirm') void confirm();
  else if (action.kind === 'zoom') zoom(action.factor);
  else apply((current, of) => moveCrop(current, of, action), 'move');
}

function onPointerDown(event: PointerEvent): void {
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  dragging.value = { x: event.clientX, y: event.clientY };
}
function onPointerMove(event: PointerEvent): void {
  if (dragging.value === undefined) return;
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  if (box.width === 0) return;
  const by = { x: (event.clientX - dragging.value.x) / box.width, y: (event.clientY - dragging.value.y) / box.height };
  dragging.value = { x: event.clientX, y: event.clientY };
  apply((current, of) => moveCrop(current, of, by), 'drag');
}

function onDrop(event: DragEvent): void {
  void take(event.dataTransfer?.files[0]);
}
</script>

<script lang="ts">
/** The browser decodes the image to learn its size; one it cannot decode rejects. */
function readWithBrowser(address: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve({ width: element.naturalWidth, height: element.naturalHeight });
    element.onerror = () => reject(new Error('undecodable'));
    element.src = address;
  });
}

/** Cuts the square on a canvas and encodes it as WebP (PNG where the browser cannot), JPEG if that would pass the API's 1 MB. Metadata never survives a canvas. */
async function encodeWithCanvas(address: string, rect: { x: number; y: number; side: number }, side: number): Promise<Blob> {
  const element = new Image();
  element.src = address;
  await element.decode();
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.drawImage(element, rect.x, rect.y, rect.side, rect.side, 0, 0, side, side);
  const blob = (type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await blob('image/webp', 0.9);
  if (webp !== null && webp.size <= 1024 * 1024) return webp;
  const jpeg = await blob('image/jpeg', 0.85);
  if (jpeg === null) throw new Error('not encoded');
  return jpeg;
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('profile.cropper.title')"
    @close="emit('close')"
  >
    <div
      class="crop"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <input
        ref="input"
        class="sr-only"
        type="file"
        tabindex="-1"
        :accept="AVATAR_TYPES.join(',')"
        :aria-label="t('profile.cropper.choose')"
        @change="take(($event.target as HTMLInputElement).files?.[0])"
      >
      <div
        v-if="placement === undefined"
        class="crop__pick"
      >
        <UiButton
          variant="secondary"
          data-part="choose-file"
          @click="input?.click()"
        >
          {{ t('profile.cropper.choose') }}
        </UiButton>
        <span class="crop__drop">{{ t('profile.cropper.drop') }}</span>
        <p class="crop__hint">
          {{ t('profile.cropper.hint') }}
        </p>
      </div>
      <template v-else>
        <div class="crop__work">
          <div
            class="crop__stage"
            role="group"
            tabindex="0"
            data-part="crop-stage"
            :aria-label="t('profile.cropper.stage')"
            :aria-describedby="`${id}-keys`"
            :data-crop="rect === undefined ? '' : `${rect.x},${rect.y},${rect.side}`"
            @keydown="onKey"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="dragging = undefined"
            @pointercancel="dragging = undefined"
          >
            <img
              class="crop__image"
              :src="url"
              alt=""
              draggable="false"
              :style="placement"
            >
          </div>
          <div
            class="crop__side"
          >
            <span class="crop__label">{{ t('profile.cropper.preview') }}</span>
            <span
              class="crop__preview"
              data-part="crop-preview"
            >
              <img
                class="crop__image"
                :src="url"
                :alt="t('profile.identity.avatarAlt', { name })"
                :style="placement"
              >
            </span>
            <div class="crop__zoom">
              <UiButton
                variant="secondary"
                data-part="zoom-out"
                @click="zoom(1 / 1.1)"
              >
                {{ t('profile.cropper.zoomOut') }}
              </UiButton>
              <UiButton
                variant="secondary"
                data-part="zoom-in"
                @click="zoom(1.1)"
              >
                {{ t('profile.cropper.zoomIn') }}
              </UiButton>
            </div>
            <UiButton
              variant="quiet"
              data-part="choose-another"
              @click="input?.click()"
            >
              {{ t('profile.cropper.another') }}
            </UiButton>
          </div>
        </div>
        <p
          :id="`${id}-keys`"
          class="crop__hint"
        >
          {{ t('profile.cropper.instructions') }}
        </p>
      </template>
      <p
        class="sr-only"
        role="status"
        aria-live="polite"
        data-part="crop-live"
      >
        {{ live }}
      </p>
      <UiNotice
        v-if="refusalText !== undefined"
        tone="error"
        data-part="crop-refused"
      >
        {{ refusalText }}
      </UiNotice>
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel-crop"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="save-crop"
        :disabled="placement === undefined"
        :busy="saving"
        @click="confirm"
      >
        {{ t('profile.cropper.save') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.crop {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.crop__pick {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-5) var(--space-4);
  text-align: center;
  background: var(--color-surface-sunken);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.crop__drop,
.crop__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.crop__work {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}

/* The frame is the square itself: what is inside it is what is sent. Its edge is the control edge, its focus the panel's ring. */
.crop__stage {
  position: relative;
  flex: none;
  width: min(16rem, 100%);
  aspect-ratio: 1;
  overflow: hidden;
  touch-action: none;
  cursor: grab;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.crop__stage:active {
  cursor: grabbing;
}

.crop__image {
  position: absolute;
  max-width: none;
  height: auto;
  pointer-events: none;
  user-select: none;
}

.crop__side {
  display: flex;
  flex: 1 1 10rem;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}

.crop__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The preview is the round mark the panel will show, at the profile's size. */
.crop__preview {
  position: relative;
  display: block;
  width: 7rem;
  aspect-ratio: 1;
  overflow: hidden;
  border: 1px solid var(--color-line-tint);
  border-radius: 50%;
}

.crop__zoom {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
