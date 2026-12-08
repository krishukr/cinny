/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { parsePushClickTarget } from './clickRoute.ts';
import { notificationEventLock } from './foregroundNotification.ts';
import { WEB_PUSH_NOTIFICATION } from './webPush.ts';

export const isMessageNotificationType = (type: unknown): boolean =>
  type === 'm.room.message' || type === 'm.sticker' || type === 'm.room.encrypted';

export const receivedByAccounts = (count: number): string => `Received by ${count} accounts`;

type StoredUnread = { unread: { highlight_count?: number; notification_count?: number } };

export function areNotificationCountsClear(
  rooms: readonly StoredUnread[],
  threads: readonly StoredUnread[]
): boolean {
  const clear = ({ unread }: StoredUnread) =>
    (unread.notification_count ?? 0) === 0 && (unread.highlight_count ?? 0) === 0;
  return rooms.every(clear) && threads.every(clear);
}

// Require an identified message, not an invite, a count-only update or an unknown notification.
export function getReadNotificationTarget(
  notification: Notification,
  userId: string,
  cutoff: number
) {
  const { data } = notification;
  const timestamp: unknown = data?.displayedAt;
  if (
    data?.type !== WEB_PUSH_NOTIFICATION ||
    data.kind !== 'message' ||
    typeof timestamp !== 'number' ||
    !Number.isFinite(timestamp) ||
    timestamp <= 0 ||
    timestamp >= cutoff
  ) {
    return undefined;
  }
  const target = parsePushClickTarget(data);
  return target?.roomId && target.eventId && target.recipients.includes(userId)
    ? target
    : undefined;
}

const withoutAccountCount = (body: string, count: number): string => {
  const label = receivedByAccounts(count);
  if (body === label) return '';
  const suffix = `\n\n${label}`;
  return body.endsWith(suffix) ? body.slice(0, -suffix.length) : body;
};

export async function clearReadMessageNotifications(
  registration: ServiceWorkerRegistration,
  locks: LockManager | undefined,
  userId: string,
  cutoff: number,
  stillRead: () => boolean
): Promise<void> {
  const visible = await registration.getNotifications();
  await Promise.allSettled(
    visible.map(async (candidate) => {
      const target = getReadNotificationTarget(candidate, userId, cutoff);
      if (!target?.roomId || !target.eventId || !stillRead()) return;
      if (!candidate.tag) {
        if (target.recipients.length === 1) candidate.close();
        return;
      }
      // Don't race a push replacing this tag with a new recipient list. If the tag is busy,
      // leave the alert as-is rather than block notification delivery or remove another account.
      if (!locks) return;
      await locks.request(
        notificationEventLock(registration.scope, target.roomId, target.eventId),
        { ifAvailable: true },
        async (lock) => {
          if (!lock || !stillRead()) return;
          const current = (await registration.getNotifications({ tag: candidate.tag })).find(
            (n) => n.tag === candidate.tag
          );
          if (!current || !stillRead()) return;
          const currentTarget = getReadNotificationTarget(current, userId, cutoff);
          if (
            !currentTarget ||
            currentTarget.roomId !== target.roomId ||
            currentTarget.eventId !== target.eventId
          )
            return;
          const recipients = currentTarget.recipients.filter((recipient) => recipient !== userId);
          if (recipients.length === 0) {
            current.close();
            return;
          }
          const preview = withoutAccountCount(current.body, currentTarget.recipients.length);
          const label = recipients.length > 1 ? receivedByAccounts(recipients.length) : undefined;
          await registration.showNotification(current.title, {
            tag: current.tag,
            body: [preview, label].filter(Boolean).join('\n\n'),
            icon: current.icon,
            silent: true,
            data: {
              type: WEB_PUSH_NOTIFICATION,
              kind: 'message',
              displayedAt: current.data.displayedAt,
              ...currentTarget,
              recipients,
            },
          });
        }
      );
    })
  );
}
