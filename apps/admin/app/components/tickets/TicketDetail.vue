<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { AgentMe, Attachment, ChangeTicketParticipantsRequest, CommonReply, MessageBodyFormat, ReplyCopyChange, ReplySettings, TicketDependency, TicketDependencyOrigin, TicketParticipants } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { UNKNOWN, cellText } from '../../utils/directory';
import { canLinkTicket } from '../../utils/escalations';
import { useProductCalendarZone } from '../../composables/useProductCalendarZone';
import { administersProduct, worksInProduct } from '../../utils/navigation';
import { PRODUCT_PARAMETER } from '../../utils/product-address';
import { problemCode, problemCustomFieldErrors } from '../../utils/problem';
import { formatDate } from '../../utils/format';
import { swipeDirection } from '../../utils/swipe';
import type { Point } from '../../utils/swipe';
import { capabilitiesOf, assignTargets as targetsOf } from '../../utils/ticket-capabilities';
import { ticketTitle } from '../../utils/ticket-people';
import { changeErrorKey, createTicketDetailStore } from '../../utils/ticket-detail-store';
import type { ReplyExtras } from '../../utils/ticket-detail-store';
import { pushToast } from '../../utils/toasts';
import { transitionsFrom } from '../../utils/transitions';
import type { WorkflowVersions } from '../../utils/workflow-versions';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiResizeHandle from '../ui/UiResizeHandle.vue';
import CompanyLinkDialog from './CompanyLinkDialog.vue';
import TicketBulletinDialog from './TicketBulletinDialog.vue';
import TopicDialog from './TopicDialog.vue';
import TicketTagsDialog from './TicketTagsDialog.vue';
import NoteComposer from './NoteComposer.vue';
import AddressBounceNotice from './AddressBounceNotice.vue';
import ReplyComposer from './ReplyComposer.vue';
import { commonReplyUrl } from '../../utils/common-replies';
import type { LinkedGroup } from '../../utils/common-replies';
import { awaitsDelivery } from '../../utils/delivery';
import { useAutomationRuleNames } from '../../composables/useAutomationRuleNames';
import { useNow } from '../../composables/useNow';
import { useTicketArticleReadings } from '../../composables/useTicketArticleReadings';
import { useTicketBulletin } from '../../composables/useTicketBulletin';
import { usePolling } from '../../composables/usePolling';
import { TICKET_POLL_INTERVAL_MS, ticketPollStep } from '../../utils/ticket-polling';
import TicketActions from './TicketActions.vue';
import TicketFields from './TicketFields.vue';
import TicketHeader from './TicketHeader.vue';
import TicketDock from './TicketDock.vue';
import TicketWideDock from './TicketWideDock.vue';
import type { DockRiding } from '../../utils/ticket-dock';
import TicketMessages from './TicketMessages.vue';
import ActivityViewSwitch from './ActivityViewSwitch.vue';
import TicketActivity from './TicketActivity.vue';
import { readActivityView, storeActivityView } from '../../utils/ticket-activity';
import type { ActivityView } from '../../utils/ticket-activity';
import EscalationsPanel from '../escalations/EscalationsPanel.vue';
import RelatedTicketsSection from './RelatedTicketsSection.vue';
import TicketArticleReadings from './TicketArticleReadings.vue';
import TicketLinearIssue from './TicketLinearIssue.vue';
import TicketTimeInStatus from './TicketTimeInStatus.vue';
import TicketSystemContext from './TicketSystemContext.vue';
import { conversationFiles, isFileField, knownAttachments } from '../../utils/file-custom-field';
import TicketCustomFields from './TicketCustomFields.vue';
import type { CustomFieldsSaveOutcome } from './TicketCustomFields.vue';
import { contextValueRows } from '../../utils/ticket-custom-fields';
import { missingFieldsText } from '../../utils/missing-fields-request';
import type { FieldValue } from '../../utils/ticket-custom-fields';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import CommonReplyDialog from './CommonReplyDialog.vue';
import { canRelateTickets } from '../../utils/ticket-relations';
import { canMoveTicket, moveNoteChoices } from '../../utils/ticket-move';
import { useMoveDestinations } from '../../composables/useMoveDestinations';
import type { AgentTicketView, MoveTicketToProductRequest, SplitTicketRequest } from '@tasuke/sdk';
import MoveToProductDialog from './MoveToProductDialog.vue';
import SplitMessageDialog from './SplitMessageDialog.vue';
import { asksDependencyConfirmation, canOpenInternalRequest, openDependencyLines, openerName } from '../../utils/internal-requests';
import { CUSTOMER_TAB, NOTICE_HASH, hashOfTab, requestHash, tabOfHash, waitsOnThisSide } from '../../utils/conversation-tabs';
import type { OpenDependencyLine } from '../../utils/internal-requests';
import OpenDependenciesDialog from '../internal-requests/OpenDependenciesDialog.vue';
import InternalRequestsPanel from '../internal-requests/InternalRequestsPanel.vue';
import DependencyOriginNotice from '../internal-requests/DependencyOriginNotice.vue';
import ConversationTabs from '../internal-requests/ConversationTabs.vue';
import type { ConversationTab } from '../internal-requests/ConversationTabs.vue';
import InternalRequestTab from '../internal-requests/InternalRequestTab.vue';
import { isFrozen } from '../../utils/frozen-data';
import FrozenNotice from '../privacy/FrozenNotice.vue';

/**
 * The open ticket: the top bar (the way back, the ticket's actions, the arrows), the header with each fact changed in place (`TicketFields`) and the selector of the «Actividad» area, the activity (ADR-0067: the conversation, the history or both), the reply to the customer (owner team only, with its undo window) and the internal note composer. It owns no rule: what is offered comes from `capabilitiesOf` and the workflow
 * of the ticket, what happens comes from the store, and the API decides. Swipes and the previous and next buttons ask the page for the neighbouring ticket.
 * `workflows` is the page's loader of workflow versions, shared with the board so a version is read once per page; without it the detail reads its own.
 */
const props = withDefaults(
  defineProps<{ ticketId: string; me: AgentMe; lookup: Lookup; now: number; canGoPrevious: boolean; canGoNext: boolean; showBack: boolean; focusEscalations?: boolean; conversationHash?: string; workflows?: WorkflowVersions; canExpand?: boolean; expanded?: boolean; refreshDirectory?: () => Promise<unknown> }>(),
  { focusEscalations: false, conversationHash: '', workflows: undefined, canExpand: false, expanded: false, refreshDirectory: () => Promise.resolve() },
);
/**
 * `back` leaves the ticket: the back button where the ticket replaces the list, the close button where it sits beside it (both do what Escape does on the page). `expand` asks the page
 * to widen the ticket over the whole workspace or to return it to the side panel (ADR-0068 §1); the page offers it on a wide screen only (`canExpand`) and says when it is widened.
 * `update:conversationHash` asks the page to write the hash of the selected conversation tab (ADR-0110 §5), which comes back as `conversationHash`.
 * `opened` says the product of the ticket once it is read, once per ticket opened: `lookup` is the directory of the product in use, so the page makes that product the ticket's.
 */
const emit = defineEmits<{ changed: []; opened: [productId: string]; navigate: [direction: 'next' | 'previous']; back: []; expand: [full: boolean]; 'update:conversationHash': [hash: string] }>();
const { t, te, locale } = useI18n();
const api = useApi();

/** The message to split and the ticket it was asked for: a confirmation only counts for the ticket it was opened on. */
/**
 * The composer open below the thread, if any: none when a ticket opens. A button for each composer the agent may use, at the foot of the ticket, opens it; while one is open the foot is gone, so its
 * own actions are the only ones. «Cancelar» closes it, and so does a note or a reply that was sent (emptied first). A closed composer stays mounted and hidden (`v-show`: out of the tab order and of the accessibility tree), so its draft, text and
 * files, is there again when it reopens; the key of each composer by ticket drops the drafts when another ticket opens. An undone reply opens the reply composer to give its text back.
 */
type Composing = 'reply' | 'note';
/** The composer the agent opened; `composing` is what of it they may still use. */
const composerAsked = ref<Composing>();
const splitting = ref<string>();
const splittingFor = ref<string>();
const confirmingSplit = ref(false);
/**
 * ADR-0095 section 10: the split of always (no request) closes the dialog and says its outcome in a toast. A split into another product keeps the dialog open until the API
 * answers: a refusal is said there with what was typed kept, and a split that went through announces the new number and stays on this ticket, which only gains the reason note
 * and the «Dividido a» mark (the agent may not be able to open the new one, ADR-0017).
 */
const splitRefusal = ref<{ code: string; reason?: string }>();
const splitDestinations = useMoveDestinations();
const closeSplit = (): void => {
  confirmingSplit.value = false;
  splitting.value = undefined;
  splittingFor.value = undefined;
};
async function confirmSplit(request: SplitTicketRequest | undefined): Promise<void> {
  const messageId = splitting.value;
  const forTicket = splittingFor.value;
  if (messageId === undefined || forTicket !== props.ticketId) return closeSplit();
  if (request === undefined) {
    confirmingSplit.value = false;
    await store.split(messageId);
    if (forTicket === props.ticketId) closeSplit();
    return;
  }
  splitRefusal.value = undefined;
  const outcome = await store.splitToProduct(messageId, request);
  if (forTicket !== props.ticketId) return;
  if (outcome.split) closeSplit();
  else splitRefusal.value = outcome.refusal;
}
/** Linking the customer of the open ticket to a company: the dialog belongs to the ticket it was opened on. */
const linkingCompany = ref(false);
/** Why the API refused the last link, until the dialog is opened again (the store's failure may be the one of any earlier change). */
const linkFailure = ref<string>();
/** The other open tickets of the customer (ADR-0041), read when the dialog opens: `undefined` until known, `failed` when it could not be read. */
const otherOpenCount = ref<number>();
const otherOpenCountFailed = ref(false);
/** Each opening of the dialog takes the next number: an answer of an earlier opening (the same ticket, a slower request) never replaces the count of the latest one. */
let countRequest = 0;
const openCompanyLink = async (): Promise<void> => {
  const forTicket = props.ticketId;
  const mine = ++countRequest;
  linkFailure.value = undefined;
  otherOpenCount.value = undefined;
  otherOpenCountFailed.value = false;
  linkingCompany.value = true;
  const count = await store.countOtherOpenTickets();
  if (forTicket !== props.ticketId || mine !== countRequest) return; // the agent moved on, or opened the dialog again: the count belongs to an earlier opening
  otherOpenCount.value = count;
  otherOpenCountFailed.value = count === undefined;
};
async function linkCompany(companyId: string | null, includeOthers: boolean): Promise<void> {
  const forTicket = props.ticketId;
  linkFailure.value = undefined;
  const done = await store.linkCompany(companyId, includeOthers);
  if (forTicket !== props.ticketId) return;
  if (done) linkingCompany.value = false;
  else linkFailure.value = store.state.failure ?? 'UNKNOWN';
}
/** Changing the topic of the open ticket (ADR-0042): the dialog belongs to the ticket it was opened on, and keeps the reason of a refusal until it is opened again. */
const changingTopic = ref(false);
/** «Responder a los relacionados» (ADR-0076 §8), or to the ones linked to its bulletin (ADR-0173 §5): the dialog belongs to the ticket, and to the group, it was opened on. */
const replyingTo = shallowRef<{ readonly bulletin?: LinkedGroup | undefined }>();
const topicFailure = ref<string>();
const openTopic = (): void => {
  topicFailure.value = undefined;
  changingTopic.value = true;
};
async function changeTopic(topicId: string): Promise<void> {
  const forTicket = props.ticketId;
  topicFailure.value = undefined;
  const done = await store.changeTopic(topicId);
  if (forTicket !== props.ticketId) return;
  if (done) changingTopic.value = false;
  else topicFailure.value = store.state.failure ?? 'UNKNOWN';
}
/** «Vincular a un comunicado» (ADR-0173 §5): the dialog belongs to the ticket it was opened on and keeps the reason of a refusal. */
const linkingBulletin = ref(false);
const bulletinFailure = ref<string>();
const openBulletin = (): void => {
  bulletinFailure.value = undefined;
  linkingBulletin.value = true;
};
async function linkBulletin(bulletinId: string): Promise<void> {
  const forTicket = props.ticketId;
  bulletinFailure.value = undefined;
  const done = await store.changeBulletin(bulletinId, true);
  if (forTicket !== props.ticketId) return;
  if (done) linkingBulletin.value = false;
  else bulletinFailure.value = store.state.failure ?? 'UNKNOWN';
}
/**
 * The tags of the open ticket (ADR-0091 §2): the dialog belongs to the ticket it was opened on and keeps the reason of a refusal; a chip's button takes its tag away at once, and a refusal
 * of that is a toast. A tag created or restored from the dialog reads the product's catalog again (`refreshDirectory`), so it is named.
 */
const changingTags = ref(false);
const tagsFailure = ref<string>();
const openTags = (): void => {
  tagsFailure.value = undefined;
  changingTags.value = true;
};
async function changeTags(change: { add: string[]; remove: string[] }): Promise<void> {
  const forTicket = props.ticketId;
  tagsFailure.value = undefined;
  const done = await store.changeTags(change, true);
  if (forTicket !== props.ticketId) return;
  if (done) changingTags.value = false;
  else tagsFailure.value = store.state.failure ?? 'UNKNOWN';
}
const removeTag = (tagId: string): Promise<boolean> => store.changeTags({ add: [], remove: [tagId] });
const askSplit = (messageId: string): void => {
  splitting.value = messageId;
  splittingFor.value = props.ticketId;
  splitRefusal.value = undefined;
  confirmingSplit.value = true;
  // Another product is the owner help desk's choice (ADR-0095 section 10); anyone else who may split has the split of always only.
  const current = ticket.value;
  if (splitToOtherProduct.value && current !== undefined) void splitDestinations.read(current.productId, current.groupId ?? null); // ADR-0116 §13: within its group
};

/**
 * ADR-0067 §1, §9: the «Actividad» area in place of the conversation. The view is each agent's last choice in this browser («Conversación» for whoever never chose); the
 * history is read again whenever the ticket or one of its escalations changed here (`activityRevision`).
 */
const activityView = ref<ActivityView>(readActivityView(props.me.id));
watch(
  () => props.me.id,
  (agentId) => (activityView.value = readActivityView(agentId)),
);
const chooseActivityView = (view: ActivityView): void => {
  activityView.value = view;
  storeActivityView(props.me.id, view);
};
const activityRevision = ref(0);

const store = createTicketDetailStore({
  api: <T>(url: string, options?: { method?: string; body?: unknown }) => api<T>(url, options as never) as Promise<T>,
  cache: useTicketCache(),
  notify: (notice) =>
    pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key, notice.params ?? {}) } : { kind: 'error', message: t(changeErrorKey(notice, (key) => te(key))) }),
  onChanged: () => {
    activityRevision.value += 1;
    emit('changed');
  },
  // Read once: the page creates its loader once, for as long as it lives.
  ...(props.workflows === undefined ? {} : { workflows: props.workflows }),
});
watch(
  () => props.ticketId,
  (id) => {
    // One instance serves every ticket of the queue (j, k, a swipe), so what belongs to the previous one is dropped here: a split waiting for confirmation, and, through the key of each
    // part below, the dialogs, the subject being edited and the note being written.
    splitting.value = undefined;
    splittingFor.value = undefined;
    confirmingSplit.value = false;
    linkingCompany.value = false;
    changingTopic.value = false;
    changingTags.value = false;
    linkingBulletin.value = false;
    replyingTo.value = undefined;
    countRequest += 1; // an answer still on its way belongs to the ticket before
    otherOpenCount.value = undefined;
    otherOpenCountFailed.value = false;
    composerAsked.value = undefined;
    void store.open(id);
  },
  { immediate: true },
);

const ticket = computed(() => store.state.ticket);
/** ADR-0170 §4: what the customer read, for the pane and for «Insertar artículo». */
const readings = useTicketArticleReadings(() => ticket.value?.id);
watch(
  () => ticket.value?.id,
  () => {
    if (ticket.value !== undefined) emit('opened', ticket.value.productId);
  },
  { immediate: true },
);
/**
 * ADR-0110: the requests of the ticket to other products (their panel holds them; «Abrir solicitud a otro producto» is also an action of the ticket), the open ones for the warning
 * before resolving, and, on a ticket that came from another one (INTERNAL), where it came from and who answers for it.
 */
const internalRequests = useTemplateRef<{ openRequest: () => void; send: (dependency: TicketDependency, body: string) => Promise<boolean> }>('internalRequests');
const openDependencies = ref<TicketDependency[]>([]);
/**
 * ADR-0110 §5: the conversations of the ticket as tabs of its activity, «Cliente» and one per request, once the panel has read them. The selected one is in the address hash
 * (`conversationHash`), applied once per ticket and per hash, so a reload or the way back keeps it; the notices' hash selects the request that waits on this side, focused, and is
 * replaced by that tab's. Every tab stays mounted (`v-show`), so a draft in any composer survives a switch.
 */
const dependencies = ref<TicketDependency[]>([]);
const dependenciesRead = ref(false);
const conversation = ref<string>(CUSTOMER_TAB);
const conversationsId = useId();
const sideId = useId();
const conversationTab = (id: string): string => `${conversationsId}-tab-${id}`;
const conversationPanel = (id: string): string => `${conversationsId}-panel-${id}`;
const activeConversation = computed(() => (dependencies.value.some((dependency) => dependency.ticketId === conversation.value) ? conversation.value : CUSTOMER_TAB));
const conversationTabs = computed((): ConversationTab[] => [
  { id: CUSTOMER_TAB, label: t('internalRequests.tabs.customer') },
  ...dependencies.value.map((dependency) => ({ id: dependency.ticketId, label: dependency.number, number: true, waiting: waitsOnThisSide(dependency) })),
]);
let hashApplied = false;
async function applyConversationHash(): Promise<void> {
  if (hashApplied || !dependenciesRead.value) return;
  hashApplied = true;
  const hash = props.conversationHash;
  const tab = tabOfHash(hash, dependencies.value);
  conversation.value = tab;
  if (hash !== NOTICE_HASH || tab === CUSTOMER_TAB) return;
  emit('update:conversationHash', requestHash(tab));
  await nextTick();
  const selected = document.getElementById(conversationTab(tab));
  selected?.scrollIntoView?.({ block: 'start' });
  selected?.focus({ preventScroll: true });
}
function dependenciesChanged(items: TicketDependency[]): void {
  dependencies.value = items;
  dependenciesRead.value = true;
  void applyConversationHash();
}
/** A tab chosen in the tabs, or in the side section (`focus`): the focus then goes to its tab, so the keyboard lands on what it opened. */
async function selectConversation(tab: string, focus = false): Promise<void> {
  conversation.value = tab;
  hashApplied = true;
  emit('update:conversationHash', hashOfTab(tab, props.conversationHash));
  if (!focus) return;
  await nextTick();
  document.getElementById(conversationTab(tab))?.focus();
}
watch(
  () => props.conversationHash,
  () => {
    hashApplied = false;
    void applyConversationHash();
  },
);
watch(
  () => props.ticketId,
  () => {
    dependencies.value = [];
    dependenciesRead.value = false;
    conversation.value = CUSTOMER_TAB;
    hashApplied = false;
  },
);
const sendToRequest = (dependency: TicketDependency) => (body: string): Promise<boolean> => internalRequests.value?.send(dependency, body) ?? Promise.resolve(false);
const canOpenRequest = computed(() => ticket.value !== undefined && canOpenInternalRequest(ticket.value));
const dependencyOrigin = ref<TicketDependencyOrigin['origin']>(null);
let originRequest = 0;
watch(
  () => (ticket.value?.source === 'INTERNAL' ? ticket.value.id : undefined),
  async (id) => {
    const mine = ++originRequest;
    dependencyOrigin.value = null;
    if (id === undefined) return;
    try {
      const answer = await api<TicketDependencyOrigin | undefined>(`/api/tickets/${encodeURIComponent(id)}/dependency-origin`);
      if (mine === originRequest) dependencyOrigin.value = answer?.origin ?? null;
    } catch {
      // Where it came from is a courtesy of the header: the ticket works without it.
    }
  },
  { immediate: true },
);
/**
 * Decision of 2026-12-03: the requester of an INTERNAL ticket is a person of the origin product (ADR-0110 §2, §5), never a customer, so its reply opener and composer name
 * the origin product and its interlocutor; while the origin is unknown, «el solicitante». Every other ticket keeps «Responder al cliente».
 */
const replyLabels = computed((): { open: string; heading: string | undefined } => {
  if (ticket.value?.source !== 'INTERNAL') return { open: t('tickets.composer.openReply'), heading: undefined };
  const origin = dependencyOrigin.value;
  if (origin === null) return { open: t('tickets.composer.openReplyRequester'), heading: t('tickets.replyComposer.headingRequester') };
  return {
    open: t('tickets.composer.openReplyTo', { product: origin.productName }),
    heading: t('tickets.replyComposer.headingTo', { product: origin.productName, name: origin.interlocutor.displayName, number: origin.number }),
  };
});
/** ADR-0170 §4: a reply being written may link the articles of the academy of the product, which is for its customers: not on an INTERNAL ticket. */
const linkedArticles = computed(() => {
  const answered = ticket.value;
  if (composing.value !== 'reply' || answered === undefined || answered.productId === null || answered.source === 'INTERNAL') return undefined;
  return { productId: answered.productId, topicId: answered.topicId };
});
/**
 * ADR-0110 §3: a change of status that resolves the ticket while the card shows open requests asks first; so does one the API refused for open requests the card did not know of.
 * Once «Resolver de todas formas» is ticked the change is repeated with the confirmation. The warning belongs to the ticket it was opened on.
 */
const resolving = ref<{ readonly ticketId: string; readonly statusId: string; readonly statusName: string; readonly lines: readonly OpenDependencyLine[] }>();
const knownLines = (): OpenDependencyLine[] => openDependencies.value.map((dependency) => ({ ticketId: dependency.ticketId, number: dependency.number, productName: dependency.productName }));
async function changeStatus(statusId: string): Promise<void> {
  const current = ticket.value;
  const move = moves.value.find((candidate) => candidate.statusId === statusId);
  if (current === undefined) return;
  const statusName = move?.name ?? '';
  if (move !== undefined && openDependencies.value.length > 0 && asksDependencyConfirmation(current.statusCategory, move.category as typeof current.statusCategory)) {
    resolving.value = { ticketId: current.id, statusId, statusName, lines: knownLines() };
    return;
  }
  await store.transition(statusId, statusName);
  const refused = store.state.dependencyRefusal;
  if (refused !== undefined && refused.statusId === statusId && current.id === props.ticketId) {
    resolving.value = { ticketId: current.id, statusId, statusName, lines: openDependencyLines(refused.openDependencies, knownLines()) };
  }
}
async function confirmResolve(): Promise<void> {
  const waiting = resolving.value;
  if (waiting === undefined || waiting.ticketId !== props.ticketId) return void (resolving.value = undefined);
  if (await store.transition(waiting.statusId, waiting.statusName, true)) resolving.value = undefined;
}
function cancelResolve(): void {
  resolving.value = undefined;
  store.dismissDependencyRefusal();
}
watch(
  () => props.ticketId,
  () => (resolving.value = undefined),
);
/** The agent of the origin product who wrote a requester message: the interlocutor the origin names, when it is them. */
const requesterAgentName = (agentId: string): string | undefined => (dependencyOrigin.value?.interlocutor.agentId === agentId ? dependencyOrigin.value.interlocutor.displayName : undefined);
const automationRuleName = useAutomationRuleNames(computed(() => ticket.value?.productId), activityRevision);
/** ADR-0102 §5.4: the zone of the product's SLA calendar, for the header's dual-time hint. */
const productZone = useProductCalendarZone(computed(() => ticket.value?.productId));
/** The open escalations of the ticket, as its panel last read them: a move to SOLVED refused by its validator then says why in so many words (golden rule 6). */
const openEscalations = ref(0);
const escalations = useTemplateRef<{ openEscalate: () => void; openLink: () => void }>('escalations');
/** ADR-0066 §7: the owner help desk links a ticket that takes escalations to an open one; the dialog is the panel's, which works with the panel hidden. */
const canLink = computed(() => ticket.value !== undefined && canLinkTicket(props.me, ticket.value));
/**
 * ADR-0076 §1, §8: the related tickets are the owner help desk's (the team that may escalate the ticket, `capabilities.escalate`): it reads them, relates and unrelates. The section holds
 * the list; how many there are tells «Derivar» how many will be linked too.
 */
const related = useTemplateRef<{ openRelate: () => Promise<void> }>('related');
const relatedCount = ref(0);
/**
 * ADR-0127 §4: who every reply goes in copy to, read with the detail and again when a message arrives (a customer's e-mail may add people). The API gives the addresses to the owner
 * help desk only and the count to everyone else; the panel keeps the answer here, in no shared cache. A failed read shows no row: the ticket works without it.
 */
const participants = ref<TicketParticipants>();
let participantsGeneration = 0;
async function readParticipants(ticketId: string, sameTicket: boolean): Promise<void> {
  const mine = ++participantsGeneration;
  if (!sameTicket) participants.value = undefined;
  try {
    const answer = await api<TicketParticipants>(`/api/tickets/${encodeURIComponent(ticketId)}/participants`);
    if (mine === participantsGeneration) participants.value = answer;
  } catch {
    if (mine === participantsGeneration) participants.value = undefined;
  }
}
watch(
  () => [props.ticketId, ticket.value?.messageCount] as const,
  ([ticketId], previous) => void readParticipants(ticketId, previous?.[0] === ticketId),
  { immediate: true },
);
const ownerHelpDesk = computed(() => capabilities.value?.escalate === true);
/**
 * ADR-0141 §3, §4: the copy is edited by the owner help desk (the API sent it the addresses) on an e-mail ticket; the API stays the authority. A change from the «En copia» row is made at once and the row
 * shows the view the API answers (the composer's edits travel with the reply instead).
 */
const editableCopy = computed(() => participants.value?.participants !== undefined && ticket.value?.source === 'EMAIL');
async function changeCopy(request: ChangeTicketParticipantsRequest): Promise<void> {
  const forTicket = props.ticketId;
  const view = await store.changeParticipants(request);
  if (forTicket !== props.ticketId) return;
  if (view !== undefined) {
    participantsGeneration++; // a read that was on its way would bring the list from before the change
    participants.value = view;
  }
  if (request.add !== undefined) header.value?.settleCopy(view === undefined ? (store.state.failure ?? 'UNKNOWN') : undefined);
}
/** ADR-0095 section 10: the split into another product is the owner help desk's, never on a closed ticket (a closed original takes no note; the API refuses it). */
const splitToOtherProduct = computed(() => ownerHelpDesk.value && ticket.value?.statusCategory !== 'CLOSED');
const canRelate = computed(() => ticket.value !== undefined && canRelateTickets(ownerHelpDesk.value, ticket.value));
/**
 * «Mover a otro producto» (ADR-0095 section 9): the owner help desk, on a ticket still being worked. The destinations are read when the dialog opens; the dialog belongs to the
 * ticket it was opened on. A move that went through announces the new number and reads this ticket again, now discarded as moved with «Movido a» in its header; the agent
 * may not be able to open the new ticket (ADR-0017), so the panel stays here. A refusal is said in the dialog, with what was typed kept.
 */
const canMove = computed(() => ticket.value !== undefined && canMoveTicket(ownerHelpDesk.value, ticket.value));
const moving = ref(false);
const moveRefusal = ref<{ code: string; reason?: string }>();
const moveDestinations = useMoveDestinations();
const moveNotes = computed(() => (ticket.value === undefined ? [] : moveNoteChoices(ticket.value.messages, (id) => props.lookup.agentName(id))));
function openMove(): void {
  const current = ticket.value;
  if (current === undefined) return;
  moveRefusal.value = undefined;
  moving.value = true;
  void moveDestinations.read(current.productId, current.groupId ?? null); // ADR-0116 §13: a ticket of a group moves within it
}
async function moveTicket(request: MoveTicketToProductRequest): Promise<void> {
  const forTicket = props.ticketId;
  moveRefusal.value = undefined;
  const outcome = await store.moveToProduct(request);
  if (forTicket !== props.ticketId) return;
  if (outcome.moved) {
    moving.value = false;
    activityRevision.value += 1;
  } else {
    moveRefusal.value = outcome.refusal;
  }
}
watch(
  () => props.ticketId,
  () => (moving.value = false),
);
/** A relation changed: the history of the ticket has a new fact. */
const relationChanged = (): void => {
  activityRevision.value += 1;
};
/**
 * «Responder a los relacionados» (ADR-0076 §3, §8): the owner help desk, on a ticket that takes replies and has related tickets. The dialog reads the group again when it opens, so the
 * list it shows is the one the API checks. A common reply that was sent or undone puts a reply in this ticket's conversation: it is read again, and the countdown of the ticket follows it.
 */
const takesReplies = computed(() => capabilities.value !== undefined && (capabilities.value.reply || capabilities.value.replyLocked));
const canReplyRelated = computed(() => relatedCount.value > 0 && takesReplies.value);
/** «Responder a los vinculados al comunicado» (ADR-0173 §5), offered as the related ones are: when its bulletin has more tickets of its product. */
const bulletin = useTicketBulletin(() => ticket.value);
const linkedGroup = computed<LinkedGroup | undefined>(() => {
  if (ticket.value === undefined || bulletin.value === undefined || !takesReplies.value) return undefined;
  const { productId, ownerTeamId } = ticket.value;
  const linked = bulletin.value.linkedProducts.find((product) => product.productId === productId)?.count ?? 0;
  return linked > 1 ? { id: bulletin.value.id, title: bulletin.value.title, productId, ownerTeamId } : undefined;
});
const { productList } = useWorkspace();
const productName = computed(() => productList.value.find((product) => product.id === ticket.value?.productId)?.name);
/**
 * ADR-0085 §4: the rules of the ticket's own product, for who may change them (its PRODUCT_ADMIN); the address names the product (ADR-0074 §2), so the screen does
 * not open on whichever product the agent had in use. Everyone else reads the warning alone.
 */
const automationRulesLink = computed(() => {
  const productId = ticket.value?.productId ?? undefined;
  if (productId === undefined || !administersProduct(props.me, productId)) return undefined;
  return `/product/automations?${PRODUCT_PARAMETER}=${encodeURIComponent(productId)}`;
});
/**
 * The fan-out prepares the replies in the background, so this ticket's held reply appears a while after the send: the ticket is read again with the conversation's
 * cadence while the common reply is being prepared, and once more when it is not (released, undone or failed). Then the reply on its way keeps it read as any other.
 */
const followed = ref<{ ticketId: string; commonReplyId: string }>();
const commonReplySent = (commonReplyId: string): void => {
  activityRevision.value += 1;
  followed.value = { ticketId: props.ticketId, commonReplyId };
  void store.refresh();
};
let followingRead = false;
async function followCommonReply(current: { ticketId: string; commonReplyId: string }): Promise<void> {
  if (current.ticketId !== props.ticketId) {
    followed.value = undefined;
    return;
  }
  if (followingRead) return;
  followingRead = true;
  try {
    const found = await api<CommonReply>(commonReplyUrl(current.commonReplyId));
    if (followed.value === current && found.status !== 'PREPARING') followed.value = undefined;
  } catch {
    if (followed.value === current) followed.value = undefined; // unreadable: the next reply on its way keeps the ticket read
  } finally {
    followingRead = false;
  }
  if (current.ticketId === props.ticketId) void store.refresh();
}
/** An escalation changed: the API may have moved the ticket (ADR-0055 §5), so it is read again, and the list too. */
const escalationChanged = (): void => {
  activityRevision.value += 1;
  void store.refresh();
  emit('changed');
};
const capabilities = computed(() => (ticket.value === undefined ? undefined : capabilitiesOf(props.me, ticket.value)));
/** ADR-0191 §4: who wrote and what they said were erased with the person; the messages keep their place, their side and their time. */
const contactName = computed(() => {
  if (ticket.value?.erasedAt !== undefined) return t('tickets.erased.person');
  return ticket.value?.contentWithheld === true ? t('tickets.frozen.person') : (ticket.value?.contact.displayName ?? '');
});
const thread = computed<AgentTicketView['messages']>(() => {
  const { messages = [], erasedAt } = ticket.value ?? {};
  return erasedAt === undefined ? messages : messages.map((message) => (message.body === '' ? { ...message, body: t('tickets.erased.message') } : message));
});
/**
 * ADR-0118 §10: the custom field catalog of the ticket's product, which names the values of «Campos» and says which ones its topic asks for. A change goes through the BFF;
 * the ticket and its history are read again, and a refusal comes back to the section with the keys it names.
 */
const fieldCatalog = useTicketFieldCatalog(computed(() => ticket.value?.productId));
const customFieldLabel = (fieldId: string): string | undefined => fieldCatalog.value?.fields.find((field) => field.id === fieldId)?.label;
/** ADR-0143 §4, §8: every file the agent view lists (messages and the ticket's files in no message), the names the activity gives a FILE field's files, and the customer's files an agent may put in a field. */
const knownFiles = computed(() => (ticket.value === undefined ? new Map<string, Attachment>() : knownAttachments(ticket.value)));
const fileNamesOf = (fieldId: string): ((attachmentId: string) => string | undefined) | undefined =>
  isFileField(fieldCatalog.value?.fields.find((field) => field.id === fieldId)) ? (attachmentId) => knownFiles.value.get(attachmentId)?.filename ?? undefined : undefined;
const fieldCandidates = computed(() => conversationFiles(ticket.value?.messages ?? []));
async function saveCustomFields(values: Record<string, FieldValue>): Promise<CustomFieldsSaveOutcome> {
  try {
    await api(`/api/tickets/${encodeURIComponent(props.ticketId)}/custom-fields`, { method: 'PUT', body: { values } });
  } catch (error) {
    return { ok: false, code: problemCode(error), fieldErrors: problemCustomFieldErrors(error) };
  }
  pushToast({ kind: 'success', message: t('tickets.toast.customFieldsChanged') });
  activityRevision.value += 1;
  void store.refresh();
  emit('changed');
  return { ok: true };
}
/**
 * The open composer is only ever one the agent may use now, so what shrinks the capabilities while it is open (the ticket closes, the owner team changes) can leave no «Cancelar» without a composer and no foot hidden
 * behind it. A composer that goes away stays closed if the capability comes back (its draft went with it); one the agent keeps is not touched, draft included (a mailbox turned read-only only locks the reply).
 */
const composing = computed<Composing | undefined>(() => {
  const may = capabilities.value;
  if (may === undefined) return undefined;
  const allowed = composerAsked.value === 'reply' ? may.reply || may.replyLocked : may.note;
  return allowed ? composerAsked.value : undefined;
});
watch(composing, (open) => {
  if (open === undefined) composerAsked.value = undefined;
});
const moves = computed(() => (ticket.value === undefined ? [] : transitionsFrom(store.state.workflow, ticket.value.statusId, props.lookup)));
const targets = computed(() => (ticket.value === undefined ? [] : targetsOf(props.me, ticket.value, props.lookup)));
const statusName = computed(() => (ticket.value === undefined ? UNKNOWN : cellText(ticket.value.statusId, props.lookup.statusName(ticket.value.statusId))));

const composer = useTemplateRef<{ clear: () => void; focus: () => void }>('composer');

/**
 * The page pins the bar at the top of the ticket's pane, and its height changes: a note under «Derivar» when it cannot be used, a second row in a narrow pane. What sits under it (the
 * widened side column, a control reached with the keyboard) follows its real height, read again whenever it changes.
 */
const bar = useTemplateRef<HTMLElement>('bar');
const barHeight = ref<number | undefined>(undefined);
let barObserver: ResizeObserver | undefined;
const measureBar = (): void => {
  if (bar.value) barHeight.value = bar.value.getBoundingClientRect().height;
};
onMounted(() => {
  if (!bar.value || typeof ResizeObserver === 'undefined') return;
  barObserver = new ResizeObserver(measureBar);
  barObserver.observe(bar.value);
  measureBar();
});
onBeforeUnmount(() => barObserver?.disconnect());

/**
 * The seal and the number stay in the bar where it is pinned over the header. Beside the list they travel to it (`TicketDock`); widened, the header leaves with the scroll of the side column, at the
 * other end of the screen, and they come up in the bar itself (`TicketWideDock`). On a phone the bar is not pinned.
 */
const docks = computed(() => props.canExpand && !props.expanded);
const riding = ref<DockRiding>('none');
const header = useTemplateRef<{ settle: (code?: string) => void; settleCopy: (code?: string) => void }>('header');
/** The editor of the subject closes with the result, or keeps its draft and says why. A result for a ticket that is no longer the open one is not for the editor in front of the agent. */
async function changeSubject(subject: string | null): Promise<void> {
  const forTicket = props.ticketId;
  const done = await store.changeSubject(subject);
  if (forTicket === props.ticketId) header.value?.settle(done ? undefined : (store.state.failure ?? 'UNKNOWN'));
}
async function toggleSurveySuppress(): Promise<void> {
  if (ticket.value === undefined) return;
  await store.setSatisfactionSurveySuppressed(!ticket.value.satisfactionSurveySuppressed);
}
async function addNote(body: string, attachmentIds: string[]): Promise<void> {
  if (!(await store.addNote(body, attachmentIds))) return;
  composer.value?.clear();
  closeComposer('note');
}

/**
 * Replies (ADR-0008): a reply is scheduled until the end of the product's undo window; its author undoes it from the thread and gets the text back in the composer. While one is
 * on its way the countdown moves every second and the ticket is read again every two, so the agent sees it leave (or fail, with a resend for the owner team).
 */
const replyComposer = useTemplateRef<{
  clear: () => void;
  restore: (text: string, format: MessageBodyFormat, attachments: readonly Attachment[], cc?: ReplyCopyChange, includeConversation?: boolean, requestMissingFields?: boolean) => Promise<void>;
  askForFields: (text: string) => void;
  focus: () => void;
}>('replyComposer');
const replyBusy = ref<string>();
/** ADR-0058 §3: the mark «Esperar respuesta del cliente» is offered while the ticket has open escalations, and travels with the reply. */
async function reply(body: string, attachmentIds: string[], awaitCustomerReply = false, extras: ReplyExtras = {}): Promise<void> {
  if ((await store.reply(body, attachmentIds, awaitCustomerReply, extras)) === undefined) return;
  replyComposer.value?.clear();
  closeComposer('reply');
}
async function undoReply(messageId: string): Promise<void> {
  replyBusy.value = messageId;
  const forTicket = props.ticketId;
  const undone = await store.cancelReply(messageId);
  replyBusy.value = undefined;
  if (undone === undefined || forTicket !== props.ticketId) return;
  composerAsked.value = 'reply';
  await nextTick();
  await replyComposer.value?.restore(undone.body, undone.bodyFormat, undone.attachments, undone.cc, undone.includeConversation === true, undone.requestMissingFields === true);
}
/**
 * ADR-0145 §8: «Pedir al cliente» is offered to who may reply, on an e-mail ticket whose link would open (the page is closed while the ticket is solved, §6). It opens the reply with a text that names the
 * fields, in the language the product writes to its customers in (Spanish when it cannot be read: the agent reads it before sending), and the link on. It is an ordinary reply from then on.
 */
const canAskFields = computed(() => capabilities.value?.reply === true && ticket.value?.source === 'EMAIL' && ticket.value.statusCategory !== 'SOLVED');
async function askForFields(labels: string[]): Promise<void> {
  const asked = ticket.value;
  if (asked === undefined) return;
  const language = await api<ReplySettings>(`/api/products/${encodeURIComponent(asked.productId ?? '')}/reply-settings`).then((settings) => settings.customerLanguage, () => 'es' as const);
  if (asked.id !== props.ticketId) return;
  composerAsked.value = 'reply';
  await nextTick();
  replyComposer.value?.askForFields(missingFieldsText(labels, asked.number, language));
}

/** Opens a composer, the field focused. */
async function openComposer(which: Composing): Promise<void> {
  composerAsked.value = which;
  await nextTick();
  (which === 'reply' ? replyComposer : composer).value?.focus();
}
/** Closes the open composer («Cancelar», its draft kept), or only `which` after its send: one that ends after the agent switched to the other composer does not close it. */
function closeComposer(which?: Composing): void {
  if (which === undefined || composerAsked.value === which) composerAsked.value = undefined;
}
/** «Cancelar»: the buttons of the foot return with the composer gone, and the focus goes back to the one that opened it. */
const replyOpener = useTemplateRef<{ $el: HTMLElement }>('replyOpener');
const noteOpener = useTemplateRef<{ $el: HTMLElement }>('noteOpener');
async function cancelComposer(): Promise<void> {
  const opener = composing.value === 'reply' ? replyOpener : noteOpener;
  closeComposer();
  await nextTick();
  opener.value?.$el.focus();
}
async function resendReply(messageId: string): Promise<void> {
  replyBusy.value = messageId;
  await store.resendReply(messageId);
  replyBusy.value = undefined;
}
const clock = useNow(1000);
/** When the ticket on screen was read: any fresh copy (opened, changed, refreshed) replaces it, so a quiet ticket is read again only once it is that old. */
let lastReadAt = Date.now();
watch(
  () => store.state.ticket,
  () => (lastReadAt = Date.now()),
);
/** The poll of the open ticket (paused while the tab is hidden): a common reply or a reply on its way is followed closely, and a quiet ticket is read every 10 s, so new messages show up. */
usePolling(() => {
  const current = ticket.value;
  if (current === undefined) return;
  const step = ticketPollStep({ following: followed.value !== undefined, awaitingDelivery: awaitsDelivery(current.messages), lastReadAt, now: Date.now() });
  if (step === 'follow-common-reply' && followed.value !== undefined) void followCommonReply(followed.value);
  else if (step === 'refresh') {
    lastReadAt = Date.now(); // a read that fails, or leaves the ticket as it was, still counts: the next quiet read waits 10 s, never a retry on every tick
    void store.refresh();
  }
}, TICKET_POLL_INTERVAL_MS);

let swipeStart: Point | undefined;
const onTouchStart = (event: TouchEvent): void => {
  const touch = event.touches[0];
  swipeStart = touch === undefined || event.touches.length > 1 ? undefined : { x: touch.clientX, y: touch.clientY };
};
const onTouchEnd = (event: TouchEvent): void => {
  const touch = event.changedTouches[0];
  const start = swipeStart;
  swipeStart = undefined;
  if (start === undefined || touch === undefined) return;
  const direction = swipeDirection(start, { x: touch.clientX, y: touch.clientY });
  if (direction === 'next' && props.canGoNext) emit('navigate', 'next');
  if (direction === 'previous' && props.canGoPrevious) emit('navigate', 'previous');
};
</script>

<template>
  <section
    class="detail"
    :class="{ 'detail--wide': expanded, 'detail--riding': docks && riding !== 'none', 'detail--riding-number': docks && riding === 'both' }"
    :style="barHeight === undefined ? undefined : { '--detail-bar-height': `${String(barHeight)}px` }"
    :aria-label="t('tickets.detail.label')"
    @touchstart.passive="onTouchStart"
    @touchend.passive="onTouchEnd"
  >
    <div
      ref="bar"
      class="detail__bar"
      :class="{ 'detail__bar--compact': canExpand }"
      data-part="bar"
    >
      <UiButton
        v-if="showBack"
        variant="quiet"
        class="detail__back"
        data-part="back"
        @click="emit('back')"
      >
        <UiIcon
          name="arrow-left"
          :size="18"
        />
        <span class="detail__back-text">{{ t('tickets.detail.back') }}</span>
      </UiButton>
      <TicketWideDock
        v-if="expanded && ticket && capabilities && store.state.status === 'ready'"
        :key="`wide-dock-${ticketId}`"
        class="detail__spacer"
        :column="sideId"
        :number="ticket.number"
        :subject="ticketTitle(ticket, t)"
        :category="ticket.statusCategory"
        :status-name="statusName"
      />
      <span
        v-else
        class="detail__spacer"
        data-part="dock-slot"
      />
      <!-- T7: «Derivar» in sight and the rare actions behind «Más acciones», in the bar: nothing sits between the header and the conversation. -->
      <TicketActions
        v-if="ticket && capabilities && store.state.status === 'ready'"
        :key="`actions-${ticketId}`"
        :ticket="ticket"
        :now="now"
        :capabilities="capabilities"
        :busy="store.state.busy"
        @discard="store.discard"
        @toggle-survey-suppress="toggleSurveySuppress"
        @restore="store.restore"
        :can-link="canLink"
        :can-relate="canRelate"
        :can-reply-related="canReplyRelated"
        :can-link-bulletin="canRelate"
        :can-unlink-bulletin="ownerHelpDesk && ticket.bulletinId !== null"
        @link-bulletin="openBulletin"
        @unlink-bulletin="store.changeBulletin(null)"
        @escalate="escalations?.openEscalate()"
        @link="escalations?.openLink()"
        @relate="related?.openRelate()"
        :can-open-internal-request="canOpenRequest"
        @reply-related="replyingTo = {}"
        :can-reply-linked="linkedGroup !== undefined"
        @reply-linked="replyingTo = { bulletin: linkedGroup }"
        @open-internal-request="internalRequests?.openRequest()"
        :can-move="canMove"
        @move="openMove"
      />
      <!-- ADR-0068: «Ampliar» / «Reducir», only on a wide screen. A picture, so the seal and the number have room at the start of the bar; its word is the tooltip and what a screen reader says. -->
      <UiButton
        v-if="canExpand"
        variant="quiet"
        data-part="expand"
        :title="t(expanded ? 'tickets.detail.reduce' : 'tickets.detail.expand')"
        @click="emit('expand', !expanded)"
      >
        <UiIcon
          :name="expanded ? 'reduce' : 'expand'"
          :size="18"
        />
        <span class="sr-only">{{ t(expanded ? 'tickets.detail.reduce' : 'tickets.detail.expand') }}</span>
      </UiButton>
      <nav
        class="detail__nav"
        :aria-label="t('tickets.detail.navigation')"
      >
        <UiButton
        variant="quiet"
        data-part="previous"
        :disabled="!canGoPrevious"
        :aria-label="t('tickets.detail.previous')"
        @click="emit('navigate', 'previous')"
      >
        <UiIcon
          name="chevron-up"
          :size="18"
        />
      </UiButton>
      <UiButton
        variant="quiet"
        data-part="next"
        :disabled="!canGoNext"
        :aria-label="t('tickets.detail.next')"
        @click="emit('navigate', 'next')"
      >
        <UiIcon
          name="chevron-down"
          :size="18"
        />
      </UiButton>
      <!-- Beside the list the ticket closes here, as with Escape; where it replaces the list the back button above is that same way out, so it is not offered twice. -->
      <UiButton
        v-if="!showBack"
        variant="quiet"
        data-part="close-ticket"
        :aria-label="t('tickets.detail.close')"
        :title="t('tickets.detail.close')"
        @click="emit('back')"
      >
        <UiIcon
          name="x"
          :size="18"
        />
      </UiButton>
      </nav>
    </div>

    <TicketDock
      v-if="docks && ticket && capabilities && store.state.status === 'ready'"
      :key="`dock-${ticketId}`"
      :number="ticket.number"
      :subject="ticketTitle(ticket, t)"
      :category="ticket.statusCategory"
      :status-name="statusName"
      @riding="(value) => (riding = value)"
    />

    <UiState
      v-if="store.state.status === 'loading' || store.state.status === 'idle'"
      kind="loading"
      :title="t('tickets.detail.loading')"
    />
    <UiState
      v-else-if="store.state.status === 'error'"
      kind="error"
      :pose="problemCode(store.state.error) === 'TICKET_NOT_FOUND' ? 'searching' : 'fixing'"
      :code="problemCode(store.state.error)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="store.open(ticketId)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <template v-else-if="ticket && capabilities">
      <!--
        ADR-0068 §2: widened, two columns: the activity and the composers on the left (where the agent reads and writes), the header, its notices and the escalations on the right.
        In the side panel and below 80rem the wrappers are not boxes (`display: contents`) and the ticket reads as one column, as before.
      -->
      <div class="detail__columns">
      <UiResizeHandle
        v-if="expanded"
        class="detail__resize"
        name="ticket-side"
        :controls="sideId"
        :min="22"
      />
      <div
        :id="sideId"
        class="detail__side"
      >
      <TicketHeader
        :key="`header-${ticketId}`"
        ref="header"
        :ticket="ticket"
        :lookup="lookup"
        :now="now"
        :can-edit="capabilities.subject"
        :saving="store.state.busy"
        :can-link-company="capabilities.linkCompany"
        :product-zone="productZone"
        :participants="participants"
        :bulletin="bulletin"
        @change-subject="changeSubject"
        @link-company="openCompanyLink"
        @add-copy="(addresses) => changeCopy({ add: addresses })"
        @remove-copy="(address) => changeCopy({ remove: [address] })"
      >
        <TicketFields
          :key="`fields-${ticketId}`"
          :ticket="ticket"
          :lookup="lookup"
          :capabilities="capabilities"
          :status-name="statusName"
          :me-id="me.id"
          :moves="moves"
          :blocked="store.state.blocked"
          :assign-targets="targets"
          :busy="store.state.busy"
          @change-topic="openTopic"
          @edit-tags="openTags"
          @remove-tag="removeTag"
          @change-priority="store.changePriority"
          @assign="store.assign"
          @transition="changeStatus"
        />
      </TicketHeader>
      <DependencyOriginNotice
        v-if="dependencyOrigin"
        :origin="dependencyOrigin"
      />
      <UiNotice
        v-if="store.state.stale"
        tone="warning"
        flush
        data-part="stale"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
      <UiNotice
        v-if="ticket.erasedAt"
        tone="fact"
        flush
        data-part="erased"
      >
        {{ t('tickets.erased.notice', { date: formatDate(ticket.erasedAt, locale) }) }}
      </UiNotice>
      <FrozenNotice
        :mark="ticket"
        of="ticket"
        flush
      />
      <UiNotice
        v-if="ticket.mailboxReadOnly"
        tone="warning"
        flush
        data-part="read-only"
      >
        {{ t('tickets.readOnlyMailbox') }}
      </UiNotice>
      <UiNotice
        v-if="ticket.reviewAutomationRules"
        tone="warning"
        flush
        data-part="review-automation-rules"
      >
        {{ t('tickets.reviewAutomationRules') }}
        <NuxtLink
          v-if="automationRulesLink !== undefined"
          class="detail__stale-link"
          :to="automationRulesLink"
        >
          {{ t('tickets.reviewAutomationRulesLink') }}
        </NuxtLink>
      </UiNotice>
      <AddressBounceNotice
        v-if="ticket.contact.addressBounce"
        :bounce="ticket.contact.addressBounce"
      />
      <UiNotice
        v-if="ticket.escalationAccess"
        tone="fact"
        flush
        data-part="escalation-access"
      >
        {{ t('escalations.panel.readOnly') }}
      </UiNotice>
      <UiNotice
        v-if="ticket.satisfactionSurveySuppressed"
        tone="fact"
        flush
        data-part="survey-suppressed"
      >
        {{ t('tickets.surveySuppressed') }}
      </UiNotice>
      <UiState
        v-if="store.state.workflowError"
        kind="error"
        :code="problemCode(store.state.workflowError)"
      />
      <EscalationsPanel
        ref="escalations"
        :ticket="ticket"
        :me="me"
        :lookup="lookup"
        :focus="focusEscalations"
        :related-count="relatedCount"
        :foot-action="capabilities.reply || composing !== undefined"
        @changed="escalationChanged"
        @open-count="(count) => (openEscalations = count)"
      />
      <InternalRequestsPanel
        ref="internalRequests"
        :ticket="ticket"
        :lookup="lookup"
        :wide="expanded"
        :selected="activeConversation"
        @changed="relationChanged"
        @select="(id) => selectConversation(id, true)"
        @dependencies="dependenciesChanged"
        @open-dependencies="(open) => (openDependencies = open)"
      />
      <RelatedTicketsSection
        ref="related"
        :ticket="ticket"
        :lookup="lookup"
        :owner-help-desk="ownerHelpDesk"
        @count="(count) => (relatedCount = count)"
        @changed="relationChanged"
      />
      <!-- ADR-0124 §2, §8: the ticket's Linear issue and the one a move detached; «Crear issue en Linear» only for an agent who works the ticket (never a VIEWER). -->
      <TicketLinearIssue
        :ticket-id="ticket.id"
        :can-create="ticket.erasedAt === undefined && !isFrozen(ticket) && worksInProduct(me, ticket.productId ?? undefined)"
        :revision="`${ticket.productId ?? ''}|${ticket.statusId}|${ticket.discard ? 'discarded' : ''}`"
      />
      <!-- ADR-0170 §4: what the customer read before they wrote; nothing for a ticket without readings. -->
      <TicketArticleReadings
        :items="readings"
        :now="clock"
      />
      <!-- ADR-0118 §6, §10: the custom field values, by their labels, editable by the agents who change the topic; nothing for a ticket and product without them, nor for one whose values are withheld (ADR-0191 §5), which would read as missing. -->
      <TicketCustomFields
        v-if="!ticket.contentWithheld"
        :key="`custom-fields-${ticketId}`"
        :values="ticket.customFields ?? []"
        :catalog="fieldCatalog"
        :topics="lookup.topics()"
        :topic-id="ticket.topicId"
        :can-edit="capabilities.triage"
        :save="saveCustomFields"
        :ticket-id="ticket.id"
        :attachments="[...knownFiles.values()]"
        :candidates="fieldCandidates"
        :can-ask="canAskFields"
        @ask="askForFields"
      />
      <!-- ADR-0118 §8, §10: what the widget knew when the ticket opened and the product's context values, read-only; nothing for a ticket without them. -->
      <TicketSystemContext
        :context="ticket.systemContext"
        :product-values="contextValueRows(ticket.customFields ?? [], fieldCatalog)"
      />
      </div>
      <div class="detail__main">
      <!-- ADR-0110 §5: with requests to other products, the conversations are tabs: the customer's (the activity and its composers) and one per request. -->
      <ConversationTabs
        v-if="dependencies.length > 0"
        :tabs="conversationTabs"
        :model-value="activeConversation"
        :label="t('internalRequests.tabs.label')"
        :base="conversationsId"
        @update:model-value="selectConversation"
      />
      <div
        v-show="activeConversation === CUSTOMER_TAB"
        :id="dependencies.length > 0 ? conversationPanel(CUSTOMER_TAB) : undefined"
        class="detail__conversation"
        :role="dependencies.length > 0 ? 'tabpanel' : undefined"
        :aria-labelledby="dependencies.length > 0 ? conversationTab(CUSTOMER_TAB) : undefined"
      >
      <!-- The tabs sit right on what they control, under the header, its notices and the escalations. -->
      <div class="detail__switch">
        <ActivityViewSwitch
          :view="activityView"
          controls="ticket-activity"
          @update:view="chooseActivityView"
        />
      </div>
      <div class="detail__body">
        <!-- ADR-0114: the time in each status is part of the ticket's history, read on demand there; it never sits between the header and the tabs. -->
        <TicketTimeInStatus
          v-if="activityView === 'history'"
          :key="`time-in-status-${ticketId}`"
          class="detail__time-in-status"
          :ticket-id="ticket.id"
        />
        <TicketActivity
          id="ticket-activity"
          data-part="activity"
          :ticket-id="ticket.id"
          :product-id="ticket.productId"
          :view="activityView"
          :lookup="lookup"
          :contact-id="ticket.contact.contactId"
          :contact-name="contactName"
          :revision="activityRevision"
          :automation-rule-name="automationRuleName"
          :custom-field-label="customFieldLabel"
          :file-names-of="fileNamesOf"
        >
          <template #default="{ facts, ticketNumber }">
            <!-- ADR-0191 §5: the API sends no message of it, and an empty conversation would read as a failure. -->
            <p
              v-if="ticket.contentWithheld"
              class="detail__withheld"
              data-part="withheld"
            >
              {{ t('tickets.frozen.conversation') }}
            </p>
            <TicketMessages
              :ticket-id="ticket.id"
              :product-id="ticket.productId"
              :messages="thread"
              :contact-name="contactName"
              :lookup="lookup"
              :can-split="capabilities.split"
              :splitting="store.state.busy ? splitting : undefined"
              :now="clock"
              :me-id="me.id"
              :can-reply="capabilities.reply"
              :reply-busy="replyBusy"
              :facts="facts"
              :ticket-number="ticketNumber"
              :contact-id="ticket.contact.contactId"
              :automation-rule-name="automationRuleName"
              :custom-field-label="customFieldLabel"
              :file-names-of="fileNamesOf"
              :requester-agent-name="requesterAgentName"
              @split="askSplit"
              @undo="undoReply"
              @resend="resendReply"
            />
          </template>
        </TicketActivity>
        <div
          v-if="composing !== undefined"
          class="detail__compose"
        >
          <UiButton
            variant="link"
            class="detail__compose-close"
            data-part="close-composer"
            @click="cancelComposer"
          >
            {{ t('tickets.composer.close') }}
          </UiButton>
        </div>
        <ReplyComposer
          v-if="capabilities.reply || capabilities.replyLocked"
          v-show="composing === 'reply'"
          :key="`reply-${ticketId}`"
          ref="replyComposer"
          :ticket-id="ticket.id"
          :locked="capabilities.replyLocked"
          :offer-await-mark="openEscalations > 0"
          :address-bounce="ticket.contact.addressBounce"
          :contact-name="contactName"
          :copies="participants?.participants"
          :editable-copy="editableCopy"
          :heading="replyLabels.heading"
          :articles="linkedArticles"
          :readings="readings"
          :busy="store.state.busy"
          @submit="reply"
        />
        <NoteComposer
          v-if="capabilities.note"
          v-show="composing === 'note'"
          :key="`composer-${ticketId}`"
          ref="composer"
          :ticket-id="ticket.id"
          :busy="store.state.busy"
          @submit="addNote"
        />
      </div>
      <!--
        The foot stays in sight while the conversation scrolls (sticky in the one scroll of the pane), so it lies outside the conversation. What it offers is what `capabilitiesOf` allows. The
        reply is the main move only where it can be sent: a read-only mailbox keeps the way to its locked composer, which says why, as a secondary button.
      -->
      <div
        v-if="composing === undefined && (capabilities.note || capabilities.reply || capabilities.replyLocked)"
        class="detail__foot"
        data-part="compose-foot"
      >
        <UiButton
          v-if="capabilities.reply || capabilities.replyLocked"
          ref="replyOpener"
          :variant="capabilities.reply ? 'action' : 'secondary'"
          data-part="open-reply"
          aria-expanded="false"
          @click="openComposer('reply')"
        >
          {{ replyLabels.open }}
        </UiButton>
        <UiButton
          v-if="capabilities.note"
          ref="noteOpener"
          variant="secondary"
          data-part="open-note"
          aria-expanded="false"
          @click="openComposer('note')"
        >
          {{ t('tickets.composer.openNote') }}
        </UiButton>
      </div>
      </div>
      <div
        v-for="dependency in dependencies"
        v-show="activeConversation === dependency.ticketId"
        :id="conversationPanel(dependency.ticketId)"
        :key="dependency.ticketId"
        class="detail__conversation"
        role="tabpanel"
        :aria-labelledby="conversationTab(dependency.ticketId)"
      >
        <InternalRequestTab
          :dependency="dependency"
          :opener-name="openerName(dependency, lookup)"
          :origin-ticket-id="ticket.id"
          :origin-number="ticket.number"
          :origin-product-name="productName"
          :now="now"
          :send="sendToRequest(dependency)"
        />
      </div>
      </div>
      </div>
      <CommonReplyDialog
        v-if="replyingTo"
        :key="`common-reply-${ticketId}`"
        open
        :origin="ticket"
        :bulletin="replyingTo.bulletin"
        :me="me"
        :lookup="lookup"
        :product-name="productName"
        @sent="commonReplySent"
        @close="replyingTo = undefined"
      />
      <MoveToProductDialog
        :key="`move-${ticketId}`"
        :open="moving"
        :number="ticket.number"
        :destinations="moveDestinations.destinations.value"
        :status="moveDestinations.status.value"
        :notes="moveNotes"
        :busy="store.state.busy"
        :refusal="moveRefusal"
        @submit="moveTicket"
        :group-restricted="(ticket.groupId ?? null) !== null"
        @retry="moveDestinations.read(ticket.productId, ticket.groupId ?? null)"
        @close="moving = false"
      />
      <TopicDialog
        :key="`topic-${ticketId}`"
        :open="changingTopic"
        :current-topic-id="ticket.topicId ?? null"
        :topics="lookup.topics()"
        :busy="store.state.busy"
        :error="topicFailure"
        @submit="changeTopic"
        @close="changingTopic = false"
      />
      <TicketTagsDialog
        :key="`tags-${ticketId}`"
        :open="changingTags"
        :product-id="ticket.productId"
        :tags="lookup.tags()"
        :current="ticket.tagIds"
        :can-create="capabilities.createTag"
        :busy="store.state.busy"
        :error="tagsFailure"
        :refresh="refreshDirectory"
        @submit="changeTags"
        @close="changingTags = false"
      />
      <TicketBulletinDialog
        :key="`bulletin-${ticketId}`"
        :open="linkingBulletin"
        :bulletin-id="ticket.bulletinId"
        :now="now"
        :busy="store.state.busy"
        :error="bulletinFailure"
        @submit="linkBulletin"
        @close="linkingBulletin = false"
      />
      <CompanyLinkDialog
        :key="`company-${ticketId}`"
        :open="linkingCompany"
        :contact-name="contactName"
        :current-company-id="ticket.contact.companyId ?? null"
        :companies="lookup.companies()"
        :busy="store.state.busy"
        :error="linkFailure"
        :other-open-count="otherOpenCount"
        :other-open-count-failed="otherOpenCountFailed"
        @submit="linkCompany"
        @close="linkingCompany = false"
      />
      <!-- Mounted only while it asks: its box is no field of the ticket the rest of the time. -->
      <OpenDependenciesDialog
        v-if="resolving !== undefined"
        :key="`resolve-${ticketId}`"
        open
        :number="ticket.number"
        :status="resolving?.statusName ?? ''"
        :dependencies="resolving?.lines ?? []"
        :busy="store.state.busy"
        @confirm="confirmResolve"
        @close="cancelResolve"
      />
      <SplitMessageDialog
        :key="`split-${ticketId}`"
        :open="confirmingSplit"
        :choose-product="splitToOtherProduct"
        :destinations="splitDestinations.destinations.value"
        :status="splitDestinations.status.value"
        :busy="store.state.busy"
        :refusal="splitRefusal"
        @submit="confirmSplit"
        :group-restricted="(ticket.groupId ?? null) !== null"
        @retry="splitDestinations.read(ticket.productId, ticket.groupId ?? null)"
        @close="closeSplit"
      />
    </template>
  </section>
</template>

<style scoped>
.detail {
  --detail-bar-height: calc(var(--tap) + 2 * var(--space-1) + 1px); /* one row of the bar until it is measured (the script keeps its real height here) */
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 100%;
  background: var(--color-surface);
}

/* In the ticket's own pane the page pins the bar at the top of the scroll ([view]/[[id]].vue), as the foot is pinned at the bottom. */
.detail__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

.detail__nav {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  margin-inline-start: auto; /* in a narrow pane it takes a second row, at the same end */
}

/* On a phone the way back, «Derivar», «Más acciones» and the arrows share one line: the way back keeps its arrow and says its words to a screen reader only. */
@media (max-width: 29.99rem) {
  .detail__back-text {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

.detail__spacer {
  flex: 1;
}

/* Beside the list the pictures of the bar give up padding, 36 px each, so the seal and the number of a scrolled ticket have room before them. A phone keeps the 44 px of a finger. */
.detail__bar--compact :deep(:is([data-part='more-actions'], [data-part='expand'])),
.detail__bar--compact .detail__nav :deep(.btn) {
  padding-inline: var(--space-2);
}

/* While the seal and the number travel to the bar (`TicketDock`), the header keeps the room and the text of its own, without the ink. */
.detail--riding-number :deep(.head__number),
.detail--riding :deep(.head__seal [data-part='seal']) {
  opacity: 0;
}

.detail__stale-link {
  margin-inline-start: var(--space-2);
  color: var(--color-link);
  font-weight: var(--font-weight-medium);
  text-decoration: underline;
}

/* The conversation lies on the canvas, a step below the header: the cards on it are white and amber, each with its edge. */
.detail__body {
  display: grid;
  flex: 1;
  align-content: start;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--color-ground);
  border-top: 1px solid var(--color-line);
}

/*
 * One conversation of the ticket (ADR-0110 §5). In one column it is not a box, as the columns' wrappers: a sticky foot cannot leave its parent, and on a phone the header alone is
 * taller than the screen, so a box here would keep the customer's foot below the fold at the top of the page. Widened, it fills the rest of the left column.
 */
.detail__conversation {
  display: contents;
}

.detail--wide .detail__conversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

/* ADR-0068 §2: one column unless widened; the wrappers of the two columns are not boxes, so the side panel and the phone read as before. */
.detail__columns,
.detail__side,
.detail__main {
  display: contents;
}

.detail__withheld {
  margin: 0;
  padding: var(--space-4);
  color: var(--color-ink-muted);
}

/* Widened: the activity takes the room on the left; the header, its notices and the escalations keep the width of the side panel on the right, and stay in sight. */
.detail--wide .detail__columns {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) var(--panel-width, var(--detail-width));
}

/* ADR-0146: in the margin of the side column, along the whole conversation. */
.detail__resize {
  --resize-offset: calc(var(--space-3) / 2);
  grid-row: 1;
  grid-column: 2;
}

.detail--wide .detail__main {
  grid-row: 1;
  grid-column: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--color-ground);
}

.detail--wide .detail__side {
  grid-row: 1;
  grid-column: 2;
  display: block;
  position: sticky;
  top: calc(var(--detail-bar-height) + var(--space-3)); /* under the pinned bar */
  align-self: start;
  max-height: calc(100vh - var(--work-inset) - var(--detail-bar-height) - 2 * var(--space-3));
  margin: var(--space-3);
  overflow-y: auto;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised); /* widened, the side column is a raised surface on the canvas, not a pane */
}

.detail--wide .detail__body {
  border-top: none;
}

.detail__switch {
  padding: var(--space-1) var(--space-4);
}

/* On the ground of the history, a box like the list of facts under it. */
.detail__body > .detail__time-in-status {
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.detail--wide .detail__switch {
  padding: var(--space-3) var(--space-4) 0;
}

/* «Cancelar», at the far end above the composer that is open. */
.detail__compose {
  display: flex;
  align-items: center;
}

.detail__compose-close {
  margin-inline-start: auto;
}

/* The buttons that open the composers: docked at the foot of the one scroll of the ticket (the pane, the left column when widened, the page on a phone), on a rule and no shadow. */
.detail__foot {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
}

/* At 320 px the two buttons give up padding to stay on one row: a foot of two rows would take a sixth of the screen. */
@media (max-width: 23.99rem) {
  .detail__foot .btn {
    padding-inline: var(--space-2);
  }
}

/* A control reached with the keyboard stops below the bar and above the foot, never under them. */
.detail :deep(:is(a, button, input, select, textarea, summary, [tabindex], [contenteditable])) {
  scroll-margin-block-start: calc(var(--detail-bar-height) + var(--space-2));
  scroll-margin-block-end: calc(var(--tap) + 2 * var(--space-2) + var(--space-2));
}

.detail :deep(.state) {
  margin: var(--space-4);
}
</style>
