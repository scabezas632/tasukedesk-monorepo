import type { AccountNoticeList, AgentNotificationList } from '@tasuke/sdk';
import { accountBellItems, alsoAlertsOnPanel, bellItems, newestFirst, newUnread, popupOf } from '../utils/notifications';
import type { BellItem } from '../utils/notifications';
import { pushToast } from '../utils/toasts';
import { useAgentPreferences } from './useAgentPreferences';

type NotificationChoices = Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined;

/** How many of the newest notices a look reads: enough for what arrives between two polls. */
const LATEST = 10;

/** One list the bell reads its newest notices from. */
type NoticeSource = () => Promise<readonly BellItem[]>;

/**
 * ADR-0102 §6.3: which new notices ALSO sound and pop up. Each look reads the newest notices of every list ON ITS OWN; a list's first answer is what is already there
 * (the page load is not news), and every later one alerts the unread notices it had not seen, of the kinds the agent did not silence on `PANEL` (never silenced:
 * `SLA_BREACHED`, `TICKET_ASSIGNED`). Every notice stays in the bell whatever this decides. A list that fails changes nothing and never keeps the others from alerting.
 */
export function noticeAlerts(deps: { readonly sources: readonly NoticeSource[]; readonly preferences: () => NotificationChoices; readonly alert: (items: readonly BellItem[]) => void }) {
  const known: Array<Set<string> | null> = deps.sources.map(() => null);
  return {
    async check(): Promise<void> {
      const looks = await Promise.allSettled(deps.sources.map((source) => source()));
      const fresh: BellItem[] = [];
      looks.forEach((look, index) => {
        if (look.status === 'rejected') return;
        const seen = known[index] ?? null; // `null`: not looked at yet (an index past the list reads `undefined` to the type checker)
        fresh.push(...newUnread(seen, look.value).filter((item) => alsoAlertsOnPanel(item.kind, deps.preferences())));
        known[index] = new Set([...(seen ?? []), ...look.value.map((item) => item.id)]);
      });
      if (fresh.length > 0) deps.alert(newestFirst(fresh)); // the new notices of every list, in the bell's order
    },
  };
}

/** A short, soft two-note chime made on the spot (no sound file). A browser that refuses to play before the agent touched the page stays silent. */
function chime(): void {
  try {
    const Context = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (Context === undefined) return;
    const context = new Context();
    const gain = context.createGain();
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.45);
    for (const [index, frequency] of [880, 1175].entries()) {
      const tone = context.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      tone.connect(gain);
      tone.start(context.currentTime + index * 0.12);
      tone.stop(context.currentTime + 0.45);
    }
    setTimeout(() => void context.close(), 600);
  } catch {
    // no sound: the pop-up and the bell still say it
  }
}

/** The bell's wiring of `noticeAlerts`: the newest notices of both lists, the agent's choices (the panel's preferences, ADR-0102 §5), a pop-up (a toast) and the chime. */
export function useNoticeAlerts(context: { readonly name: () => string; readonly providers: () => ReadonlyArray<{ readonly name: string; readonly label: string }> }) {
  const api = useApi();
  const { productList } = useWorkspace();
  const { preferences } = useAgentPreferences();
  const { t, locale } = useI18n();
  return noticeAlerts({
    sources: [
      async () => bellItems((await api<AgentNotificationList>('/api/me/notifications', { query: { limit: LATEST } })).items, productList.value),
      async () => accountBellItems((await api<AccountNoticeList>('/api/me/account-notices', { query: { limit: LATEST } })).items, { name: context.name(), providers: context.providers() }),
    ],
    preferences: () => preferences.value.notifications,
    alert: (items) => {
      const [first] = items;
      if (first === undefined) return;
      const words = items.length === 1 ? popupOf(first, { t, locale: locale.value, now: Date.now() }) : { message: t('shell.notifications.popupMany', { count: items.length }, items.length) };
      pushToast({ kind: 'info', ...words });
      chime();
    },
  });
}
