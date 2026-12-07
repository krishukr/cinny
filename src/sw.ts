/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

/// <reference lib="WebWorker" />

import { getWebPushNotification, WEB_PUSH_NOTIFICATION } from './push/webPush';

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

self.addEventListener('push', (event: PushEvent) => {
  let payload: unknown;
  try {
    payload = event.data?.json();
  } catch {
    // Still show a generic notification for malformed payloads.
  }
  const { title, body } = getWebPushNotification(payload);
  event.waitUntil(
    self.registration.showNotification(title, {
      ...(body ? { body } : {}),
      icon: new URL('public/android/android-chrome-192x192.png', self.registration.scope).href,
      data: { type: WEB_PUSH_NOTIFICATION },
    })
  );
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  if (event.notification.data?.type !== WEB_PUSH_NOTIFICATION) return;
  event.notification.close();
  event.waitUntil(
    (async () => {
      // The gateway does not identify the receiving account yet. Open the account selector
      // instead of passing the event to an arbitrary signed-in window.
      const appUrl = self.registration.scope;
      const windows = await self.clients.matchAll({ type: 'window' });
      const selector = windows.find((client) => client.url === appUrl);
      if (selector) {
        await selector.focus();
        return;
      }
      await self.clients.openWindow(appUrl);
    })()
  );
});
