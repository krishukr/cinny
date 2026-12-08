/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import type { GetSyncOK } from 'neurone/lib/api/matrix/client/v3/sync';
import type { NotificationChunk } from 'neurone/lib/api/types';
import { isNotificationForEvent } from './foregroundNotification.ts';

export type LiveNotificationEvents = Map<string, Set<string>>;

export function getLiveNotificationEvents(sync: GetSyncOK, userId: string): LiveNotificationEvents {
  const matches: LiveNotificationEvents = new Map();
  Object.entries(sync.rooms?.join ?? {}).forEach(([roomId, { timeline }]) => {
    if (timeline?.limited) return;
    timeline?.events.forEach((event) => {
      if (
        event.sender === userId ||
        !event.event_id ||
        'state_key' in event ||
        !['m.room.message', 'm.sticker', 'm.room.encrypted'].includes(event.type)
      ) {
        return;
      }
      const ids = matches.get(roomId) ?? new Set<string>();
      ids.add(event.event_id);
      matches.set(roomId, ids);
    });
  });
  return matches;
}

export function matchesLiveNotification(
  notification: NotificationChunk,
  live: LiveNotificationEvents,
  eligibleRooms: ReadonlySet<string>
): boolean {
  const eventId = notification?.event?.event_id;
  return (
    typeof eventId === 'string' &&
    notification.read === false &&
    eligibleRooms.has(notification.room_id) &&
    live.get(notification.room_id)?.has(eventId) === true
  );
}

export function matchesBackgroundNotification(
  data: unknown,
  userId: string,
  roomId: string,
  eventId: string
): boolean {
  return isNotificationForEvent(data, { v: 1, recipient: userId, roomId, eventId });
}
