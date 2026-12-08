/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { parsePushClickTarget, toPushClickTarget } from './clickRoute.ts';
import type { PushRoute } from './clickRoute.ts';
import { WEB_PUSH_NOTIFICATION } from './webPush.ts';

export type NotificationEventRoute = PushRoute & { roomId: string; eventId: string };

type Presentation = { title: string; body?: string };

export function notificationEventLock(scope: string, roomId: string, eventId: string): string {
  return `cinny-notification:${JSON.stringify([scope, roomId, eventId])}`;
}

export async function foregroundNotificationTag(route: NotificationEventRoute): Promise<string> {
  const key = JSON.stringify([route.recipient, route.roomId, route.eventId]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return `cinny-foreground:${Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')}`;
}

export function isNotificationForEvent(data: unknown, route: NotificationEventRoute): boolean {
  if (
    typeof data !== 'object' ||
    !data ||
    !('type' in data) ||
    data.type !== WEB_PUSH_NOTIFICATION
  ) {
    return false;
  }
  const target = parsePushClickTarget(data);
  return (
    target?.roomId === route.roomId &&
    target.eventId === route.eventId &&
    target.recipients.includes(route.recipient)
  );
}

// Use the same persistent registration as the worker. The worker can reuse this alert without
// ringing twice, and the notification keeps working if the originating window closes.
export async function showForegroundNotification(
  registration: ServiceWorkerRegistration,
  locks: LockManager,
  route: NotificationEventRoute,
  preview: Presentation,
  eligible: () => boolean
): Promise<'shown' | 'duplicate' | 'skipped'> {
  const tag = await foregroundNotificationTag(route);
  return locks.request(
    notificationEventLock(registration.scope, route.roomId, route.eventId),
    { signal: AbortSignal.timeout(1000) },
    async () => {
      const visible = await registration.getNotifications();
      if (!eligible()) return 'skipped';
      if (visible.some((n) => isNotificationForEvent(n.data, route))) return 'duplicate';
      await registration.showNotification(preview.title, {
        tag,
        body: preview.body,
        icon: new URL('public/android/android-chrome-192x192.png', registration.scope).href,
        silent: true,
        data: {
          type: WEB_PUSH_NOTIFICATION,
          kind: 'message',
          displayedAt: Date.now(),
          ...toPushClickTarget(route),
        },
      });
      return 'shown';
    }
  );
}
