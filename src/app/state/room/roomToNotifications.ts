/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { atom, useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';
import { UnreadNotificationCounts } from 'neurone/lib/api/types';
import { useRoomsNotificationPreferencesContext } from '../../hooks/useRoomsNotificationPreferences';
import { ClientContext } from '../../../client/context';
import { useObservableValue, useObservableValueListener } from '../../hooks/useObservableValue';

export type Notifications = UnreadNotificationCounts & {
  threads: Map<string, UnreadNotificationCounts>;
};
export type RoomToNotifications = Map<string, Notifications>;

export const roomToNotificationsAtom = atom<RoomToNotifications>(new Map());
export const roomNotificationOwnerAtom = atom<string | undefined>(undefined);

const publishRoomNotificationsAtom = atom(
  null,
  (
    _get,
    set,
    notificationsAtom: typeof roomToNotificationsAtom,
    userId: string,
    value: RoomToNotifications
  ) => {
    set(notificationsAtom, value);
    set(roomNotificationOwnerAtom, userId);
  }
);

export const useBindRoomToNotificationsAtom = (
  ct: ClientContext,
  notificationsAtom: typeof roomToNotificationsAtom
) => {
  const publishRoomNotifications = useSetAtom(publishRoomNotificationsAtom);
  const { userId } = ct.session;
  const roomsNotificationPreferences = useRoomsNotificationPreferencesContext();
  const notifications = useObservableValue(ct.notifications);
  const threadNotifications = useObservableValue(ct.threadNotifications);
  const spaceRooms = useObservableValue(ct.spaceRooms);

  const processNotifications = useCallback(() => {
    const { mute } = roomsNotificationPreferences;

    const roomToThreadsNotifications = new Map<string, Map<string, UnreadNotificationCounts>>();
    threadNotifications.forEach((item) => {
      if (spaceRooms.has(item.roomId) || mute.has(item.roomId)) return;

      const tn: Map<string, UnreadNotificationCounts> =
        roomToThreadsNotifications.get(item.roomId) ?? new Map();
      tn.set(item.threadId, item.unread);
      roomToThreadsNotifications.set(item.roomId, tn);
    });

    const roomToNotifications: RoomToNotifications = new Map();
    notifications.forEach((item) => {
      if (spaceRooms.has(item.id) || mute.has(item.id)) return;

      roomToNotifications.set(item.id, {
        ...item.unread,
        threads: new Map(),
      });
    });

    roomToThreadsNotifications.forEach((tn, roomId) => {
      const n = roomToNotifications.get(roomId) ?? { threads: new Map() };
      n.threads = tn;
      roomToNotifications.set(roomId, n);
    });

    publishRoomNotifications(notificationsAtom, userId, roomToNotifications);
  }, [
    notifications,
    threadNotifications,
    publishRoomNotifications,
    notificationsAtom,
    userId,
    roomsNotificationPreferences,
    spaceRooms,
  ]);

  useEffect(() => {
    if (!ct.firstSync.read) {
      processNotifications();
    }
  }, [ct.firstSync, processNotifications]);

  useObservableValueListener(
    ct.firstSync,
    useCallback(() => {
      processNotifications();
    }, [processNotifications])
  );
};
