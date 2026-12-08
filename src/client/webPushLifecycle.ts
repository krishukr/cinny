/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { getPushers, GetPushersOK, postPushersSet } from 'neurone/lib/api/matrix/client/v3/pushers';
import { MatrixRequest, parseMatrixResp } from 'neurone/lib/matrix-request';
import { deletePushers, mergePushers, PusherRef, toPusherRemoval } from '../push/lifecycle';
import type { WebPushConfig } from '../push/webPush';
import { getLegacyWebPush } from './legacyWebPush';
import { getLocalStorageItem, setLocalStorageItem } from './localStorage';
import type { Session } from './sessions';

const browserScope = (): string => new URL(import.meta.env.BASE_URL, window.location.origin).href;

const getStoreKey = ({ baseUrl, userId, deviceId }: Session): string =>
  `web-push-bindings:${JSON.stringify([browserScope(), baseUrl, userId, deviceId])}`;

export const getWebPushBindings = (session: Session): PusherRef[] =>
  getLocalStorageItem<PusherRef[]>(getStoreKey(session), []) ?? [];

export const saveWebPushBindings = (session: Session, pushers: PusherRef[]): void => {
  const key = getStoreKey(session);
  if (pushers.length === 0) localStorage.removeItem(key);
  else setLocalStorageItem(key, pushers);
};

export const withWebPushLock = <T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> =>
  navigator.locks
    ? navigator.locks.request(`cinny-web-push:${browserScope()}`, { signal }, action)
    : action();

export async function getWebPushRegistration(): Promise<ServiceWorkerRegistration> {
  const scope = browserScope();
  const registration = await navigator.serviceWorker?.getRegistration(scope);
  if (!registration?.active || registration.scope !== scope) {
    throw new Error('Background notifications are not ready. Reload Cinny and try again.');
  }
  return registration;
}

export async function getWebPushManager(): Promise<PushManager> {
  return (await getWebPushRegistration()).pushManager;
}

export async function listPushers(request: MatrixRequest) {
  const [err, result] = await parseMatrixResp<GetPushersOK>(await request(getPushers({})));
  if (err) throw new Error('Could not load your notification settings. Try again.');
  return result.pushers;
}

export async function removePushers(
  request: MatrixRequest,
  pushers: PusherRef[],
  signal?: AbortSignal
): Promise<PusherRef[]> {
  return deletePushers(pushers, async (pusher) => {
    signal?.throwIfAborted();
    const body = toPusherRemoval(pusher);
    const [error] = await parseMatrixResp(await request(postPushersSet({ body }), signal));
    if (error) throw new Error('The homeserver could not remove a pusher.');
  });
}

export function getWebPushRefs(
  session: Session,
  config?: WebPushConfig,
  current?: PushSubscriptionJSON
): PusherRef[] {
  const stored = getWebPushBindings(session);
  if (!config) return stored;

  const refs: PusherRef[] = [];
  const legacy = getLegacyWebPush(session);
  if (legacy) refs.push({ app_id: config.webPushAppID, pushkey: legacy.pushkey });
  const pushkey = current?.keys?.p256dh;
  if (pushkey) refs.push({ app_id: config.webPushAppID, pushkey });
  return mergePushers(stored, refs);
}

export async function cleanupWebPushBeforeLogout(
  request: MatrixRequest,
  session: Session,
  config?: WebPushConfig
): Promise<void> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<void>((resolve) => {
      timeout = setTimeout(() => {
        controller.abort();
        resolve();
      }, 3000);
    });
    const cleanup = withWebPushLock(async () => {
      const subscription = config
        ? await getWebPushManager()
            .then((manager) => manager.getSubscription())
            .catch(() => null)
        : null;
      const refs = getWebPushRefs(session, config, subscription?.toJSON());
      await removePushers(request, refs, controller.signal);
    }, controller.signal);
    await Promise.race([cleanup, limit]);
  } catch {
    // Logout must still revoke the device if push cleanup is unavailable or times out.
  } finally {
    clearTimeout(timeout);
  }
}
