<script setup lang="ts">
import type { Attachment, CannedResponseAttachment } from '@tasuke/sdk';
import { computed, reactive, ref, useId, watch } from 'vue';
import { useApi } from '../../composables/useApi';
import { fileRefusalCode, formatBytes, MAX_FILES, refusalOf } from '../../utils/attachments';
import { problemCode, problemReason } from '../../utils/problem';
import UiChip from '../ui/UiChip.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * The files of a note or a reply being written (ADR-0049), as chips inside the editor's frame (its `attachments` slot): chosen through `choose()`, which the attach tool of the
 * editor's bar calls, or dropped on the chips, each one is uploaded at once through the BFF and waits,
 * pending, for the message to be sent. What the API would refuse (too big, too many, a type it does not take) is said next to the file, with the words of its code.
 * The parent reads `attachmentIds()` when it sends, and empties it with `clear()` once the message is written. `seed()` adds files already uploaded for this draft: the pending copies
 * of a quick reply's files (ADR-0080 §7), which go with the message and can be removed like any other. A copy that would take the message past its file count, or past
 * `maxTotalBytes` with the files already in it (a reply's outbound total), is shown refused and not sent.
 * `upload()` takes a file the text editor was given (pasted, dropped, or chosen from its toolbar, ADR-0087 §4) the same way and answers what it became, for the
 * editor to put in the text; removing a file says so with `removed`, so the text drops it too.
 */
const props = defineProps<{ ticketId: string; disabled?: boolean; maxTotalBytes?: number }>();
/** Every change of the list: the ids of the files that arrived, and whether one is still on its way (the message waits for it). */
const emit = defineEmits<{ change: [state: { ids: string[]; uploading: boolean }]; removed: [attachmentId: string] }>();
const { t, locale } = useI18n();
const api = useApi();

interface Item {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  state: 'uploading' | 'ready' | 'failed';
  attachment?: Pick<Attachment, 'id' | 'scanStatus'> & { readonly contentType?: string };
  code?: string;
  /** The total the file did not fit in, when that is why it was refused. */
  overTotal?: number;
}

const id = useId();
const items = ref<Item[]>([]);
const dragging = ref(false);
const input = ref<HTMLInputElement>();
let counter = 0;

/** The draft holds the most files a message carries: nothing more can be attached until one is removed. */
const full = computed(() => items.value.filter((item) => item.state !== 'failed').length >= MAX_FILES);
const uploading = computed(() => items.value.some((item) => item.state === 'uploading'));
const ready = computed(() => items.value.filter((item) => item.state === 'ready'));
/** ADR-0193 §4: the names of the files the antivirus could not check: they go with the message, and the agent is told before sending them. */
const unscannable = computed(() => ready.value.filter((item) => item.attachment?.scanStatus === 'UNSCANNABLE').map((item) => item.name));
const unscannableNames = computed(() => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(unscannable.value));

async function upload(item: Item, file: File): Promise<void> {
  const form = new FormData();
  form.append('file', file, file.name);
  try {
    item.attachment = await api<Attachment>(`/api/tickets/${encodeURIComponent(props.ticketId)}/attachments`, { method: 'POST', body: form });
    item.state = 'ready';
  } catch (error) {
    item.state = 'failed';
    item.code = fileRefusalCode(problemCode(error), problemReason(error));
  }
}

/** One file added to the list and uploaded; what the API refused (or what is refused before asking) stays in the list with its reason. */
function addOne(file: File): Promise<Item> {
  const item = reactive<Item>({ key: `f${(counter += 1)}`, name: file.name, size: file.size, state: 'uploading' });
  items.value.push(item);
  const code = refusalOf(file, items.value.filter((other) => other.state !== 'failed').length - 1);
  if (code !== undefined) {
    item.state = 'failed';
    item.code = code;
    return Promise.resolve(item);
  }
  return upload(item, file).then(() => item);
}

function add(files: FileList | readonly File[] | null | undefined): void {
  if (props.disabled === true || files === null || files === undefined) return;
  for (const file of Array.from(files)) void addOne(file);
}

/** A file for the text: uploaded like a chosen one; answers its id, name and type once it arrived, or nothing when it was refused. */
async function uploadForText(file: File): Promise<{ id: string; name: string; contentType: string } | undefined> {
  if (props.disabled === true) return undefined;
  const item = await addOne(file);
  return item.state === 'ready' && item.attachment !== undefined ? { id: item.attachment.id, name: item.name, contentType: item.attachment.contentType ?? file.type } : undefined;
}

/** Files the API already copied as pending uploads of this ticket; one beyond the limit of a message is said and left out, as a chosen file would be. */
function seed(copies: readonly CannedResponseAttachment[]): void {
  for (const copy of copies) {
    const kept = items.value.filter((other) => other.state !== 'failed');
    const total = kept.reduce((sum, other) => sum + other.size, 0);
    const item = reactive<Item>({ key: `f${(counter += 1)}`, name: copy.fileName, size: copy.size, state: 'ready', attachment: { id: copy.id, scanStatus: copy.scanStatus } });
    if (kept.length >= MAX_FILES) {
      item.state = 'failed';
      item.code = 'TOO_MANY_ATTACHMENTS';
    } else if (props.maxTotalBytes !== undefined && total + copy.size > props.maxTotalBytes) {
      item.state = 'failed';
      item.code = 'ATTACHMENT_TOO_LARGE';
      item.overTotal = props.maxTotalBytes;
    }
    items.value.push(item);
  }
}

function onPick(event: Event): void {
  const target = event.target as HTMLInputElement;
  add(target.files);
  target.value = ''; // the same file may be chosen again after it was removed
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  add(event.dataTransfer?.files);
}

function remove(key: string): void {
  const removed = items.value.find((item) => item.key === key);
  items.value = items.value.filter((item) => item.key !== key);
  if (removed?.state === 'ready' && removed.attachment !== undefined) emit('removed', removed.attachment.id);
}

const attachmentIds = (): string[] => ready.value.flatMap((item) => (item.attachment === undefined ? [] : [item.attachment.id]));
watch(items, () => emit('change', { ids: attachmentIds(), uploading: uploading.value }), { deep: true });

defineExpose({
  attachmentIds,
  /** Opens the file chooser: the attach tool of the editor's bar. */
  choose: (): void => input.value?.click(),
  /** Takes files dropped on the editor's frame, as if they were chosen. */
  add,
  full,
  uploading,
  /** Whether the text may draw this image: never one the antivirus could not look into (ADR-0193 §4). */
  drawable: (attachmentId: string): boolean => !ready.value.some((item) => item.attachment?.id === attachmentId && item.attachment.scanStatus === 'UNSCANNABLE'),
  seed,
  upload: uploadForText,
  clear: (): void => void (items.value = []),
});
</script>

<template>
  <div
    class="files"
    :class="{ 'files--dragging': dragging }"
    data-part="attachments"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <input
      :id="id"
      ref="input"
      class="files__input"
      type="file"
      multiple
      tabindex="-1"
      :disabled="disabled || full"
      :aria-label="t('tickets.attachments.choose')"
      data-part="attachment-input"
      @change="onPick"
    >
    <ul
      v-if="items.length > 0"
      class="files__list"
      :aria-label="t('tickets.attachments.listLabel')"
    >
      <UiChip
        v-for="item in items"
        :key="item.key"
        class="files__item"
        :data-state="item.state"
        data-part="attachment-item"
        :remove-label="t('tickets.attachments.remove', { name: item.name })"
        @remove="remove(item.key)"
      >
        <span class="files__name">{{ item.name }}</span>
        <span class="files__size">{{ formatBytes(item.size, locale) }}</span>
        <span
          v-if="item.state === 'uploading'"
          class="files__state"
          role="status"
        >{{ t('tickets.attachments.uploading') }}</span>
        <span
          v-else-if="item.state === 'failed'"
          class="files__error"
          role="alert"
        >{{ item.overTotal === undefined ? t(`errors.${item.code ?? 'UNKNOWN'}`) : t('tickets.attachments.overTotal', { max: formatBytes(item.overTotal, locale) }) }}</span>
        <span
          v-else-if="item.attachment?.scanStatus === 'NOT_SCANNED'"
          class="files__state"
        >{{ t('tickets.attachments.notScanned') }}</span>
        <span
          v-else-if="item.attachment?.scanStatus === 'UNSCANNABLE'"
          class="files__state files__state--warned"
        >{{ t('tickets.attachments.scan.UNSCANNABLE') }}</span>
      </UiChip>
    </ul>
    <UiNotice
      v-if="unscannable.length > 0"
      class="files__notice"
      tone="warning"
      compact
      data-part="attachments-unscannable"
    >
      {{ t('tickets.attachments.unscannableToSend', { names: unscannableNames }) }}
    </UiNotice>
  </div>
</template>

<style scoped>
.files--dragging {
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.files__input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

/* One wrapping row of chips between the text and the editor's bar. */
.files__list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin: 0;
  padding: 0 0 var(--space-2);
  list-style: none;
}

.files__item {
  max-inline-size: 100%;
}

.files__name {
  overflow-wrap: anywhere;
}

.files__size,
.files__state {
  margin-inline-start: var(--space-1);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.files__state--warned {
  font-weight: 700;
  color: var(--color-ink);
}

.files__notice {
  margin-block-end: var(--space-2);
  overflow-wrap: anywhere;
}

.files__error {
  margin-inline-start: var(--space-1);
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink);
}
</style>
