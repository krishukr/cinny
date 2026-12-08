/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

/// <reference lib="WebWorker" />

import { getWebPushNotification, WEB_PUSH_NOTIFICATION } from './push/webPush';
import {
  getPushClickUrl,
  isLegacyMessageNotification,
  NotificationClickTarget,
  parsePushClickTarget,
  PUSH_CLICK_MESSAGE,
  PushRoute,
  readLegacyNotificationTarget,
  readPushPayloadRoute,
  toPushClickTarget,
} from './push/clickRoute';
import { savePushClick } from './push/clickStore';
import {
  foregroundNotificationTag,
  isNotificationForEvent,
  notificationEventLock,
  NotificationEventRoute,
} from './push/foregroundNotification';
import { isMessageNotificationType, receivedByAccounts } from './push/notificationCleanup';

declare const self: ServiceWorkerGlobalScope;

type SessionInfo = {
  accessToken: string;
  baseUrl: string;
};

let _requestId = 0;
const getRequestId = () => {
  _requestId += 1;
  return _requestId;
};

const pendingSessionRequests = new Map<number, (sessionInfo: SessionInfo | undefined) => void>();

async function requestSession(clientId: string, origin: string): Promise<SessionInfo | undefined> {
  const client = await self.clients.get(clientId);
  if (!client) return undefined;

  const id = getRequestId();

  const sessionPromise = new Promise<SessionInfo | undefined>((resolve) => {
    pendingSessionRequests.set(id, resolve);
    client.postMessage({ type: 'session-request', id, origin });
  });

  const timeout = new Promise<undefined>((resolve) => {
    setTimeout(() => {
      resolve(undefined);
      pendingSessionRequests.delete(id);
    }, 3000);
  });

  return Promise.race([sessionPromise, timeout]);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
    })()
  );
});

/**
 * Receive session updates from clients
 */
self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const client = event.source as Client | null;
  if (!client) return;

  const { type, id, accessToken, baseUrl } = event.data || {};

  if (type === 'session-request') {
    const requestResolver = pendingSessionRequests.get(id);
    pendingSessionRequests.delete(id);
    requestResolver?.({ accessToken, baseUrl });
  }
});

const MEDIA_PATHS = ['/_matrix/client/v1/media/download', '/_matrix/client/v1/media/thumbnail'];

function mediaPath(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    return MEDIA_PATHS.some((p) => pathname.startsWith(p));
  } catch {
    return false;
  }
}

function validMediaRequest(url: string, baseUrl: string): boolean {
  return MEDIA_PATHS.some((p) => {
    const validUrl = new URL(p, baseUrl);
    return url.startsWith(validUrl.href);
  });
}

function fetchConfig(token: string): RequestInit {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: 'default',
  };
}

self.addEventListener('fetch', (event: FetchEvent) => {
  const { url, method } = event.request;

  if (method !== 'GET' || !mediaPath(url)) return;

  const { clientId } = event;
  if (!clientId) return;

  event.respondWith(
    requestSession(clientId, new URL(url).origin).then((s) => {
      if (s && validMediaRequest(url, s.baseUrl)) {
        return fetch(url, fetchConfig(s.accessToken));
      }
      return fetch(event.request);
    })
  );
});

function requestClientAnswer(
  client: WindowClient,
  message: object,
  timeout: number
): Promise<boolean> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    let timer: ReturnType<typeof setTimeout>;
    const finish = (accepted: boolean) => {
      clearTimeout(timer);
      port1.close();
      resolve(accepted);
    };
    timer = setTimeout(() => finish(false), timeout);
    port1.onmessage = (event) => finish(event.data === true);
    try {
      client.postMessage(message, [port2]);
    } catch {
      port2.close();
      finish(false);
    }
  });
}

async function showWebPush(payload: unknown): Promise<void> {
  const { title, body } = getWebPushNotification(payload);
  const route = readPushPayloadRoute(payload);
  const target = route && toPushClickTarget(route);
  const { registration } = self;
  const message =
    !!payload &&
    typeof payload === 'object' &&
    'type' in payload &&
    isMessageNotificationType(payload.type);
  const data = { type: WEB_PUSH_NOTIFICATION, ...target };
  const options: NotificationOptions = {
    ...(body ? { body } : {}),
    icon: new URL('public/android/android-chrome-192x192.png', registration.scope).href,
    data:
      message && target?.roomId && target.eventId
        ? { ...data, kind: 'message', displayedAt: Date.now() }
        : data,
  };
  const locks = self.navigator?.locks;
  if (target?.roomId && target.eventId && route && locks) {
    const eventRoute: NotificationEventRoute = {
      ...route,
      roomId: target.roomId,
      eventId: target.eventId,
    };
    try {
      const pageTag = await foregroundNotificationTag(eventRoute);
      // Distinct background previews must never replace one another, even for the same event.
      const identity = JSON.stringify([target.roomId, target.eventId, title, body]);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
      const tag = `${WEB_PUSH_NOTIFICATION}:${Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, '0')
      ).join('')}`;
      await locks.request(
        notificationEventLock(registration.scope, eventRoute.roomId, eventRoute.eventId),
        { signal: AbortSignal.timeout(1000) },
        async () => {
          const foreground = (await registration.getNotifications({ tag: pageTag })).find((n) =>
            isNotificationForEvent(n.data, eventRoute)
          );
          if (foreground) {
            // Display the page's existing alert again on the same tag, without requesting sound.
            // This satisfies userVisibleOnly even on browsers that require a show per push.
            await registration.showNotification(foreground.title, {
              ...options,
              tag: pageTag,
              body: foreground.body,
              silent: true,
              data: foreground.data,
            });
            return;
          }
          const visible = (await registration.getNotifications({ tag })).find(
            (notification) =>
              notification.tag === tag && notification.data?.type === WEB_PUSH_NOTIFICATION
          );
          const prior = parsePushClickTarget(visible?.data);
          if (
            visible &&
            (!prior || prior.roomId !== target.roomId || prior.eventId !== target.eventId)
          ) {
            // Leave an unfamiliar notification intact rather than dropping its recipients.
            await registration.showNotification(title, options);
            return;
          }
          const recipients = [...new Set([...(prior?.recipients ?? []), ...target.recipients])];
          const count = recipients.length > 1 ? receivedByAccounts(recipients.length) : undefined;
          const cleanable = message && (!visible || visible.data?.kind === 'message');
          await registration.showNotification(title, {
            ...options,
            tag,
            ...(visible && { silent: true }),
            ...(count && { body: body ? `${body}\n\n${count}` : count }),
            data: {
              ...data,
              recipients,
              ...(cleanable && { kind: 'message', displayedAt: Date.now() }),
            },
          });
        }
      );
      return;
    } catch {
      // Unsupported locking/notification enumeration (or timeout): show this push separately.
    }
  }
  // Show a visible fallback even when the gateway does not identify an event or recipient.
  await registration.showNotification(title, options);
}

self.addEventListener('push', (event: PushEvent) => {
  let payload: unknown;
  try {
    payload = event.data?.json();
  } catch {
    // Still show a generic notification for malformed payloads.
  }
  event.waitUntil(showWebPush(payload));
});

function offerPushClick(client: WindowClient, route: PushRoute, probe: boolean): Promise<boolean> {
  // Probe only the account; the room and event go only to the matching window.
  return requestClientAnswer(
    client,
    {
      type: PUSH_CLICK_MESSAGE,
      probe,
      route: probe ? { v: route.v, recipient: route.recipient } : route,
    },
    250
  );
}

async function openPushClick(click: NotificationClickTarget | undefined): Promise<void> {
  const { scope } = self.registration;
  const windows = await self.clients.matchAll({ type: 'window' });
  if (click) {
    if ('recipients' in click && click.recipients.length === 1) {
      const { roomId, eventId } = click;
      const route: PushRoute = { v: 1, recipient: click.recipients[0], roomId, eventId };
      const matches = await Promise.all(
        windows.map((client) => offerPushClick(client, route, true))
      );
      const target = windows.find((_, index) => matches[index]);
      if (target && (await offerPushClick(target, route, false))) {
        await target.focus().catch(() => undefined);
        return;
      }
    }
    // With multiple or unknown recipients, let the page check its session list first.
    const id = await savePushClick(scope, click);
    if (id) {
      const opened = await self.clients.openWindow(getPushClickUrl(scope, id)).catch(() => null);
      if (opened) return;
    }
  }
  const selector = windows.find((client) => client.url === scope);
  if (selector) await selector.focus();
  else await self.clients.openWindow(scope);
}

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  const { data } = event.notification;
  const current = data?.type === WEB_PUSH_NOTIFICATION;
  if (!current && !isLegacyMessageNotification(data)) return;
  event.notification.close();
  event.waitUntil(
    openPushClick(current ? parsePushClickTarget(data) : readLegacyNotificationTarget(data))
  );
});
