<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Mailbox } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { mailboxRows } from '../../utils/mailboxes';
import type { MailboxProduct, MailboxRow } from '../../utils/mailboxes';
import { formatDateTime } from '../../utils/format';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from './ConfigDialog.vue';
import MailboxDialog from './MailboxDialog.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from './ConfigPageAction.vue';
import UiState from '../ui/UiState.vue';

/**
 * The support mailboxes (ADR-0048 §2-3): their address and aliases, whose they are (a product, or the default mailbox whose mail goes to triage), the state of the connection and what to do
 * about it. Connecting sends the browser to Google, where the person signs in AS THE MAILBOX and grants Gmail access to that mailbox only; when Google revoked the grant (a password
 * change), the row says so and asks to connect again: until then intake is paused and replies wait. The API decides who may do what.
 */
const props = defineProps<{
  mailboxes: readonly Mailbox[];
  products: readonly MailboxProduct[];
  allowDefault: boolean;
  /** A new mailbox can be registered (the product screen offers it while the product has none). */
  canRegister: boolean;
  submit: SubmitAction;
  /** Starts the consent at Google for a mailbox: resolves with a refusal's code, or never (the browser leaves). */
  connect: (mailboxId: string) => Promise<string | undefined>;
}>();
const { t, te, locale } = useI18n();

const rows = computed(() => mailboxRows(props.mailboxes, props.products));
const formOpen = ref(false);
const editing = ref<Mailbox>();
function openRegister(): void {
  editing.value = undefined;
  formOpen.value = true;
}
function openEdit(row: MailboxRow): void {
  editing.value = row.mailbox;
  formOpen.value = true;
}

const connecting = ref<string>();
const connectError = ref<string>();
async function startConnection(row: MailboxRow): Promise<void> {
  connecting.value = row.id;
  connectError.value = undefined;
  const code = await props.connect(row.id);
  connecting.value = undefined;
  if (code !== undefined) connectError.value = code;
}

const disconnecting = ref<MailboxRow>();
const disconnectAction = useDialogAction(props.submit);
function openDisconnect(row: MailboxRow): void {
  disconnectAction.reset();
  disconnecting.value = row;
}
async function disconnect(): Promise<void> {
  const row = disconnecting.value;
  if (row !== undefined && (await disconnectAction.run({ kind: 'mailbox.disconnect', mailboxId: row.id }))) disconnecting.value = undefined;
}
const when = (value: string | null): string => (value === null ? '' : formatDateTime(value, locale.value));
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <p class="cfg-muted panel__help">
        {{ t('mailboxes.help') }}
      </p>
      <ConfigPageAction>
        <UiButton
          v-if="canRegister"
          data-part="register"
          @click="openRegister"
        >
          {{ t('mailboxes.register') }}
        </UiButton>
      </ConfigPageAction>
    </div>
    <p
      v-if="connectError"
      class="panel__error"
      role="alert"
      data-part="connect-error"
    >
      {{ t(problemMessageKey(connectError, (key) => te(key))) }}
    </p>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('mailboxes.empty.title')"
      :description="t('mailboxes.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('mailboxes.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('mailboxes.columns.address') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('mailboxes.columns.owner') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('mailboxes.columns.state') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions cfg-table__actions--many"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="row in rows"
          :key="row.id"
          role="row"
          :data-address="row.mailbox.address"
        >
          <td role="cell" :data-label="t('mailboxes.columns.address')">
            <span
              class="cfg-strong"
              data-part="address"
            >{{ row.mailbox.address }}</span>
            <span
              v-for="alias in row.mailbox.aliases"
              :key="alias"
              class="cfg-muted alias"
              data-part="alias"
            >{{ alias }}</span>
            <span
              v-if="row.mailbox.plusAddressing"
              class="cfg-tag"
              data-part="plus"
            >{{ t('mailboxes.plusOn') }}</span>
          </td>
          <td role="cell" :data-label="t('mailboxes.columns.owner')">
            <span data-part="owner">{{ row.isDefault ? t('mailboxes.defaultOwner') : (row.productLabel ?? t('mailboxes.unknownProduct')) }}</span>
          </td>
          <td role="cell" :data-label="t('mailboxes.columns.state')">
            <span
              class="cfg-tag"
              :class="{ 'cfg-tag--archived': row.mailbox.status !== 'CONNECTED' }"
              data-part="state"
            >{{ t(`mailboxes.status.${row.mailbox.status}`) }}</span>
            <span
              class="cfg-tag"
              :class="{ 'cfg-tag--archived': row.mailbox.mode === 'READ_ONLY' }"
              data-part="mode"
            >{{ t(`mailboxes.mode.${row.mailbox.mode}`) }}</span>
            <span
              v-if="row.mailbox.status === 'CONNECTED' && row.mailbox.connectedAt"
              class="cfg-muted since"
            >{{ t('mailboxes.connectedSince', { when: when(row.mailbox.connectedAt) }) }}</span>
            <p
              v-if="row.warning === 'revoked'"
              class="warning"
              role="status"
              data-part="revoked"
            >
              {{ t('mailboxes.revoked') }}
            </p>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                v-if="row.action !== 'disconnect'"
                :variant="row.action === 'reconnect' ? 'action' : 'secondary'"
                data-part="connect"
                :busy="connecting === row.id"
                :aria-label="t(`mailboxes.${row.action}Of`, { address: row.mailbox.address })"
                @click="startConnection(row)"
              >
                {{ t(`mailboxes.${row.action}`) }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="edit"
                :aria-label="t('mailboxes.editOf', { address: row.mailbox.address })"
                @click="openEdit(row)"
              >
                {{ t('mailboxes.edit') }}
              </UiButton>
              <UiButton
                v-if="row.action === 'disconnect'"
                variant="quiet"
                data-part="disconnect"
                :aria-label="t('mailboxes.disconnectOf', { address: row.mailbox.address })"
                @click="openDisconnect(row)"
              >
                {{ t('mailboxes.disconnect') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <MailboxDialog
      :open="formOpen"
      :mailbox="editing"
      :products="products"
      :allow-default="allowDefault"
      :submit="submit"
      @close="formOpen = false"
    />

    <ConfigDialog
      :open="disconnecting !== undefined"
      :title="t('mailboxes.disconnectTitle', { address: disconnecting?.mailbox.address ?? '' })"
      :submit-label="t('mailboxes.disconnectSubmit')"
      :busy="disconnectAction.busy.value"
      :error="disconnectAction.error.value"
      @submit="disconnect"
      @close="disconnecting = undefined"
    >
      <p data-part="disconnect-text">
        {{ t('mailboxes.disconnectText') }}
      </p>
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
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.panel__help {
  flex: 1 1 20rem;
  margin: 0;
}

/* An error, or a revoked mailbox in its row, said in words on its own ground with its edge, never a colour alone. */
.panel__error,
.warning {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.warning {
  margin-top: var(--space-1);
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.alias,
.since {
  display: block;
  font-size: var(--text-sm);
}
</style>
