/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

export type PusherRef = { app_id: string; pushkey: string };

export const samePusher = (a: PusherRef, b: PusherRef): boolean =>
  a.app_id === b.app_id && a.pushkey === b.pushkey;

export const toPusherRemoval = ({ app_id: appId, pushkey }: PusherRef) => ({
  kind: null,
  app_id: appId,
  pushkey,
});

export const mergePushers = (...lists: PusherRef[][]): PusherRef[] =>
  Array.from(new Map(lists.flat().map((p) => [JSON.stringify([p.app_id, p.pushkey]), p])).values());

export async function deletePushers(
  pushers: PusherRef[],
  remove: (pusher: PusherRef) => Promise<void>
): Promise<PusherRef[]> {
  const failed: PusherRef[] = [];
  await mergePushers(pushers).reduce(
    (previous, pusher) =>
      previous.then(async () => {
        try {
          await remove(pusher);
        } catch {
          failed.push(pusher);
        }
      }),
    Promise.resolve()
  );
  return failed;
}

export async function finishWebPushRegistration(
  current: PusherRef,
  previous: PusherRef[],
  save: (pushers: PusherRef[]) => void,
  remove: (pushers: PusherRef[]) => Promise<PusherRef[]>
): Promise<PusherRef[]> {
  const stale = previous.filter((p) => !samePusher(p, current));
  // Persist both keys first so an interrupted cleanup can be retried later.
  save([current, ...stale]);
  const failed = await remove(stale);
  save([current, ...failed]);
  return failed;
}

export type BrowserPushStatus = 'disabled' | 'enabled' | 'needs-repair' | 'needs-cleanup';

export function browserPushStatus(
  current: PusherRef | undefined,
  tracked: PusherRef[],
  usable: boolean
): BrowserPushStatus {
  if (current && usable) {
    return tracked.some((p) => !samePusher(current, p)) ? 'needs-cleanup' : 'enabled';
  }
  return current || tracked.length > 0 ? 'needs-repair' : 'disabled';
}

export async function replaceBrowserSubscription<T extends Pick<PushSubscription, 'unsubscribe'>>(
  current: T | null,
  hasOtherAccounts: boolean,
  subscribe: () => Promise<T>
): Promise<T> {
  if (current) {
    if (hasOtherAccounts) {
      throw new Error(
        'Sign out of other local accounts before replacing this shared subscription.'
      );
    }
    if (!(await current.unsubscribe())) {
      throw new Error('The browser could not remove its existing subscription. Try again.');
    }
  }
  return subscribe();
}
