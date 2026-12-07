/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { postPushersSet } from 'neurone/lib/api/matrix/client/v3/pushers';
import { parseMatrixResp } from 'neurone/lib/matrix-request';
import { clearLegacyWebPush, getLegacyWebPush } from '../../client/legacyWebPush';
import { getLocalStorageItem } from '../../client/localStorage';
import { CLIENT_SESSIONS_STORE_KEY, Session, Sessions } from '../../client/sessions';
import {
  getWebPushBindings,
  getWebPushManager,
  getWebPushRefs,
  listPushers,
  removePushers,
  saveWebPushBindings,
  withWebPushLock,
} from '../../client/webPushLifecycle';
import type { ClientContext } from '../../client/context';
import {
  browserPushStatus,
  BrowserPushStatus,
  finishWebPushRegistration,
  mergePushers,
  PusherRef,
  replaceBrowserSubscription,
  samePusher,
} from '../../push/lifecycle';
import {
  canRestoreLegacyWebPush,
  createWebPusher,
  isWebPusher,
  matchesApplicationServerKey,
  WebPushConfig,
} from '../../push/webPush';
import { useClient } from './useClient';
import { useSession } from './useSessions';

export function supportsWebPush(): boolean {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

const expired = ({ expirationTime }: PushSubscription): boolean =>
  expirationTime !== null && expirationTime <= Date.now();

function getWebPushQueryKey({ baseUrl, userId, deviceId }: Session, config?: WebPushConfig) {
  return ['web-push', baseUrl, userId, deviceId, config?.webPushAppID];
}

async function registerWebPush(
  ct: ClientContext,
  config: WebPushConfig,
  subscription: PushSubscriptionJSON
): Promise<PusherRef> {
  const body = createWebPusher(config, subscription, navigator.language || 'en');
  const [err] = await parseMatrixResp(await ct.requestAuthJSON(postPushersSet({ body })));
  if (err) throw new Error('The homeserver could not enable push. Try again.');
  return { app_id: body.app_id, pushkey: body.pushkey };
}

export function useWebPushStatus(config: WebPushConfig | undefined, enabled: boolean) {
  const ct = useClient();
  const session = useSession();

  return useQuery({
    queryKey: getWebPushQueryKey(session, config),
    enabled: !!config && enabled,
    retry: 2,
    queryFn: (): Promise<BrowserPushStatus> =>
      withWebPushLock(async () => {
        if (!config) return 'disabled';
        const tracked = getWebPushRefs(session, config);
        const subscription = await (await getWebPushManager()).getSubscription();
        if (!subscription) return browserPushStatus(undefined, tracked, false);
        const pushers = await listPushers(ct.requestAuthJSON);
        const subscriptionJSON = subscription.toJSON();
        const registered = pushers.find((pusher) => isWebPusher(pusher, config, subscriptionJSON));
        const appKey = subscription.options.applicationServerKey;
        const usable =
          !expired(subscription) &&
          window.Notification.permission === 'granted' &&
          (!appKey || matchesApplicationServerKey(appKey, config));

        if (registered) {
          const current = { app_id: registered.app_id, pushkey: registered.pushkey };
          const live = mergePushers(
            [current],
            tracked.filter((trackedPusher) => pushers.some((p) => samePusher(p, trackedPusher)))
          );
          saveWebPushBindings(session, live);
          clearLegacyWebPush(session);
          return browserPushStatus(current, live, usable);
        }
        if (
          usable &&
          canRestoreLegacyWebPush(
            getLegacyWebPush(session),
            subscriptionJSON,
            appKey,
            config,
            window.Notification.permission
          )
        ) {
          // The old client removed its homeserver pusher when visible. Reattach it once.
          const current = await registerWebPush(ct, config, subscriptionJSON);
          const live = mergePushers(
            [current],
            tracked.filter((trackedPusher) => pushers.some((p) => samePusher(p, trackedPusher)))
          );
          saveWebPushBindings(session, live);
          clearLegacyWebPush(session);
          return browserPushStatus(current, live, true);
        }
        return browserPushStatus(undefined, tracked, false);
      }),
  });
}

export type WebPushAction = 'enable' | 'disable' | 'repair' | 'recreate' | 'reset';

export function useChangeWebPush(config?: WebPushConfig) {
  const ct = useClient();
  const session = useSession();
  const queryClient = useQueryClient();
  const queryKey = getWebPushQueryKey(session, config);

  return useMutation({
    mutationFn: async (action: WebPushAction) => {
      if (!config) throw new Error('Web Push is not configured.');
      if (
        (action === 'enable' || action === 'repair' || action === 'recreate') &&
        window.Notification.permission !== 'granted'
      ) {
        const permission = await window.Notification.requestPermission();
        if (permission !== 'granted') {
          throw new Error('Allow notifications in your browser before enabling push.');
        }
      }
      await withWebPushLock(async () => {
        if (action === 'reset') {
          const all = await listPushers(ct.requestAuthJSON);
          clearLegacyWebPush(session);
          const failed = await removePushers(ct.requestAuthJSON, all);
          saveWebPushBindings(
            session,
            getWebPushBindings(session).filter((p) => failed.some((ref) => samePusher(p, ref)))
          );
          if (failed.length > 0) {
            throw new Error(`${failed.length} pusher(s) could not be removed. Retry Reset All.`);
          }
          return;
        }

        if (action === 'disable') {
          const current = await getWebPushManager()
            .then((manager) => manager.getSubscription())
            .catch(() => null);
          const previous = getWebPushRefs(session, config, current?.toJSON());
          clearLegacyWebPush(session);
          const failed = await removePushers(ct.requestAuthJSON, previous);
          saveWebPushBindings(session, failed);
          if (failed.length > 0)
            throw new Error('Some registrations could not be disabled. Retry.');
          return;
        }

        const pushManager = await getWebPushManager();
        const current = await pushManager.getSubscription();
        const previous = getWebPushRefs(session, config, current?.toJSON());
        const subscribe = () =>
          pushManager
            .subscribe({ userVisibleOnly: true, applicationServerKey: config.vapidPublicKey })
            .catch(() => {
              throw new Error(
                'Could not subscribe this browser. Check permission or recreate the subscription.'
              );
            });
        let subscription: PushSubscription;
        if (action === 'recreate') {
          const sessions = getLocalStorageItem<Sessions>(CLIENT_SESSIONS_STORE_KEY, []) ?? [];
          const hasOtherAccounts = sessions.some(
            (entry) =>
              entry.baseUrl !== session.baseUrl ||
              entry.userId !== session.userId ||
              entry.deviceId !== session.deviceId
          );
          subscription = await replaceBrowserSubscription(current, hasOtherAccounts, () => {
            saveWebPushBindings(session, previous);
            return subscribe();
          });
        } else {
          // A missing subscription can be repaired without changing a subscription that other
          // accounts still share. A key mismatch or stale live subscription needs explicit rebuild.
          if (current && expired(current)) {
            throw new Error('The existing subscription expired. Recreate it to restore push.');
          }
          subscription = await subscribe();
        }

        const registered = await registerWebPush(ct, config, subscription.toJSON());
        clearLegacyWebPush(session);
        const failed = await finishWebPushRegistration(
          registered,
          previous,
          (pushers) => saveWebPushBindings(session, pushers),
          (pushers) => removePushers(ct.requestAuthJSON, pushers)
        );
        if (failed.length > 0) {
          throw new Error(
            'Push is enabled, but old registrations could not be removed. Retry Repair.'
          );
        }
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey, exact: true }),
  });
}
