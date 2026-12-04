import { ref } from 'vue';
import type { MySubscription, MySubscriptionList } from '@tasuke/sdk';
import { isFollowing, targetSegment } from '../utils/subscriptions';
import type { FollowTarget } from '../utils/subscriptions';

/**
 * ADR-0140 §1, §6: what the agent follows (`GET /api/me/subscriptions`) and the two changes they make to it. A follow or an unfollow shows at once and the list is read again after a
 * follow, which is where the name and the date of the new entry come from; a change the API refuses is rethrown for the caller to say, and leaves the list as it was. A list that could
 * not be read at all is `error`; one that was read stays `ready` when a later reading fails.
 */
export function useSubscriptions() {
  const api = useApi();
  const items = ref<MySubscription[]>([]);
  const status = ref<'loading' | 'ready' | 'error'>('loading');

  async function load(): Promise<void> {
    try {
      items.value = (await api<MySubscriptionList>('/api/me/subscriptions')).items;
      status.value = 'ready';
    } catch {
      if (status.value !== 'ready') status.value = 'error';
    }
  }

  async function follow(target: FollowTarget, id: string): Promise<void> {
    await api(`/api/me/subscriptions/${targetSegment(target)}/${id}`, { method: 'PUT' });
    if (!isFollowing(items.value, target, id)) items.value = [...items.value, { target, targetId: id, name: null, companyName: null, createdAt: new Date().toISOString() }];
    status.value = 'ready';
    await load();
  }

  async function unfollow(target: FollowTarget, id: string): Promise<void> {
    await api(`/api/me/subscriptions/${targetSegment(target)}/${id}`, { method: 'DELETE' });
    items.value = items.value.filter((item) => !(item.target === target && item.targetId.toLowerCase() === id.toLowerCase()));
  }

  return { items, status, load, follow, unfollow, isFollowing: (target: FollowTarget, id: string): boolean => isFollowing(items.value, target, id) };
}
