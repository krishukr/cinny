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
  updateWebPusherRecipient,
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
  return ['web-push', baseUrl, userId, deviceId, config?.webPushAppID, config?.clickRouting];
}

async function registerWebPush(
  ct: ClientContext,
  config: WebPushConfig,
  subscription: PushSubscriptionJSON
): Promise<PusherRef> {
  const body = createWebPusher(config, subscription, navigator.language || 'en', ct.session.userId);
  const [err] = await parseMatrixResp(await ct.requestAuthJSON(postPushersSet({ body })));
  if (err) throw new Error('Could not enable background notifications. Try again.');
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
        const data = registered?.data;
        const endpointMatches =
          !!data && 'endpoint' in data && data.endpoint === subscriptionJSON.endpoint;
        const appKey = subscription.options.applicationServerKey;
        const usable =
          !expired(subscription) &&
          window.Notification.permission === 'granted' &&
          (!appKey || matchesApplicationServerKey(appKey, config));

        if (registered) {
          const update =
            usable &&
            endpointMatches &&
            updateWebPusherRecipient(config, registered, subscriptionJSON, session.userId);
          if (update) {
            // Routing enrichment is best effort: a working subscription stays enabled.
            await ct
              .requestAuthJSON(postPushersSet({ body: update }), AbortSignal.timeout(3000))
              .catch(() => undefined);
          }
          const current = { app_id: registered.app_id, pushkey: registered.pushkey };
          const live = mergePushers(
            [current],
            tracked.filter((trackedPusher) => pushers.some((p) => samePusher(p, trackedPusher)))
          );
          saveWebPushBindings(session, live);
          clearLegacyWebPush(session);
          return browserPushStatus(current, live, usable && endpointMatches);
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
      if (!config) throw new Error('Background notifications are not configured.');
      if (
        (action === 'enable' || action === 'repair' || action === 'recreate') &&
        window.Notification.permission !== 'granted'
      ) {
        const permission = await window.Notification.requestPermission();
        if (permission !== 'granted') {
          throw new Error('Allow notifications in your browser’s site settings and try again.');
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
            const subscriptions = failed.length === 1 ? 'subscription' : 'subscriptions';
            throw new Error(
              `Could not remove ${failed.length} notification ${subscriptions}. Try again.`
            );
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
            throw new Error('Could not fully disable background notifications. Try again.');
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
                'Could not set up background notifications. Check your browser’s notification permissions or choose Recreate.'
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
            throw new Error(
              'This browser’s subscription has expired. Choose Recreate to restore background notifications.'
            );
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
            'Background notifications are on, but some old subscriptions could not be removed. Choose Repair to try again.'
          );
        }
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey, exact: true }),
  });
}
