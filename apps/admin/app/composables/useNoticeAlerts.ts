import type { AccountNoticeList, AgentNotificationList } from '@tasuke/sdk';
import { accountBellItems, alsoAlertsOnPanel, bellItems, bellText, mergeBellItems, newUnread } from '../utils/notifications';
import type { BellItem } from '../utils/notifications';
import { pushToast } from '../utils/toasts';

type NotificationChoices = Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined;

/** How many of the newest notices a look reads: enough for what arrives between two polls. */
const LATEST = 10;

/**
 * ADR-0102 §6.3: which new notices ALSO sound and pop up. Each look reads the newest notices; the first look is what is already there (the page load is not news), and
 * every later one alerts the unread notices it had not seen, of the kinds the agent did not silence on `PANEL` (never silenced: `SLA_BREACHED`, `TICKET_ASSIGNED`).
 * Every notice stays in the bell whatever this decides. A look that fails changes nothing.
 */
export function noticeAlerts(deps: { readonly latest: () => Promise<readonly BellItem[]>; readonly preferences: () => NotificationChoices; readonly alert: (items: readonly BellItem[]) => void }) {
  let known: Set<string> | null = null;
  return {
    async check(): Promise<void> {
      let items: readonly BellItem[];
      try {
        items = await deps.latest();
      } catch {
        return;
      }
      const fresh = newUnread(known, items).filter((item) => alsoAlertsOnPanel(item.kind, deps.preferences()));
      known = new Set([...(known ?? []), ...items.map((item) => item.id)]);
      if (fresh.length > 0) deps.alert(fresh);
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

/** The bell's wiring of `noticeAlerts`: the newest notices of both lists, the agent's choices from `GET /v1/me`, a pop-up (a toast) and the chime. */
export function useNoticeAlerts(context: { readonly name: () => string; readonly providers: () => ReadonlyArray<{ readonly name: string; readonly label: string }> }) {
  const api = useApi();
  const { agent, productList } = useWorkspace();
  const { t } = useI18n();
  return noticeAlerts({
    latest: async () => {
      const [tickets, mine] = await Promise.all([
        api<AgentNotificationList>('/api/me/notifications', { query: { limit: LATEST } }),
        api<AccountNoticeList>('/api/me/account-notices', { query: { limit: LATEST } }),
      ]);
      return mergeBellItems(bellItems(tickets.items, productList.value), accountBellItems(mine.items, { name: context.name(), providers: context.providers() }));
    },
    preferences: () => agent.value?.preferences?.notifications,
    alert: (items) => {
      const [first] = items;
      if (first === undefined) return;
      pushToast({ kind: 'info', message: items.length === 1 ? bellText(first, t) : t('shell.notifications.popupMany', { count: items.length }, items.length) });
      chime();
    },
  });
}
