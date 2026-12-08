/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useCallback, useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { useNavigate } from 'react-router-dom';
import {
  getNotifications,
  GetNotificationsOK,
} from 'neurone/lib/api/matrix/client/v3/notifications';
import { parseMatrixResp } from 'neurone/lib/matrix-request';
import LogoSVG from '../../../../public/res/svg/cinny.svg';
import NotificationSound from '../../../../public/sound/notification.ogg';
import {
  getLiveNotificationEvents,
  LiveNotificationEvents,
  matchesBackgroundNotification,
  matchesLiveNotification,
} from '../../../push/desktopPreview';
import { getWebPushNotification } from '../../../push/webPush';
import { showForegroundNotification } from '../../../push/foregroundNotification';
import { getWebPushRegistration } from '../../../client/webPushLifecycle';
import { useClient } from '../../hooks/useClient';
import { useRoomNavigate } from '../../hooks/useRoomNavigate';
import { useInboxNotificationsSelected } from '../../hooks/router/useInbox';
import { useSelectedRoom } from '../../hooks/router/useSelectedRoom';
import { useSound } from '../../hooks/useSound';
import {
  getRoomsTotalNotifications,
  getRoomTotalNotifications,
} from '../../state/hooks/roomNotifications';
import { useSetting } from '../../state/hooks/settings';
import { roomToNotificationsAtom } from '../../state/room/roomToNotifications';
import { notificationPermission, tryNotify } from '../../utils/dom';
import { getMxIdLocalPart } from '../../utils/matrix';
import { isMobilePhone } from '../../utils/user-agent';
import { getInboxNotificationsPath } from '../pathUtils';

export function DesktopMessageNotifications({
  hasBackgroundPush,
  coordinateForeground,
}: {
  hasBackgroundPush: boolean;
  coordinateForeground: boolean;
}) {
  const ct = useClient();
  const { userId } = ct.session;
  const navigate = useNavigate();
  const { navigateRoom } = useRoomNavigate();
  const selectedRoom = useSelectedRoom();
  const inboxSelected = useInboxNotificationsSelected();
  const { play } = useSound(NotificationSound);
  const [showNotifications] = useSetting('showNotifications');
  const [soundEnabled] = useSetting('isNotificationSounds');
  const notificationSound = soundEnabled && !isMobilePhone();

  const current = useAtomValue(roomToNotificationsAtom);
  const previous = useRef(current);
  const live = useRef<LiveNotificationEvents>();
  const pending = useRef<AbortController>();
  const shown = useRef<{ notification: Notification; displayedAt: number }>();
  const delivered = useRef(new Set<string>());
  const options = {
    selectedRoom,
    inboxSelected,
    hasBackgroundPush,
    coordinateForeground,
    showNotifications,
    notificationSound,
    unreads: current,
    navigateRoom,
  };
  const active = useRef(options);
  active.current = options;
  const canCoordinate = useCallback(
    () =>
      active.current.coordinateForeground &&
      (!active.current.hasBackgroundPush || document.visibilityState === 'visible') &&
      active.current.showNotifications &&
      notificationPermission('granted') &&
      !!navigator.locks,
    []
  );

  useEffect(() => {
    const unsubscribe = ct.sync.observable.subscribe((result) => {
      const sync = result?.[1];
      if (sync && !ct.firstSync.read) live.current = getLiveNotificationEvents(sync, userId);
    });
    const unsubscribeRead = ct.notificationsReadThrough.subscribe((cutoff) => {
      if (cutoff === undefined) return;
      pending.current?.abort();
      if (shown.current && shown.current.displayedAt < cutoff) {
        shown.current.notification.close();
        shown.current = undefined;
      }
    });
    return () => {
      unsubscribe();
      unsubscribeRead();
      pending.current?.abort();
      shown.current?.notification.close();
    };
  }, [ct, userId]);

  useEffect(() => {
    const old = previous.current;
    previous.current = current;
    if (old === current || !live.current) return;

    const increased = [...current].filter(
      ([roomId, counts]) =>
        getRoomTotalNotifications(counts).count > getRoomTotalNotifications(old.get(roomId)).count
    );
    if (increased.length === 0) return;
    const events: LiveNotificationEvents = new Map();
    increased.forEach(([roomId]) => {
      const ids = live.current?.get(roomId);
      if (ids) events.set(roomId, ids);
      live.current?.delete(roomId);
    });
    if (hasBackgroundPush && !canCoordinate()) return;

    const isLookingAt = (roomId: string) =>
      document.hasFocus() &&
      (active.current.inboxSelected || active.current.selectedRoom === roomId);
    if (increased.every(([roomId]) => isLookingAt(roomId))) return;

    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;

    const deliver = async () => {
      const eligible = new Set(increased.map(([roomId]) => roomId));
      const thisRoomIsUnread = (roomId: string) =>
        getRoomTotalNotifications(active.current.unreads.get(roomId)).count > 0;
      const canShow = () => active.current.showNotifications && notificationPermission('granted');
      let exact;
      if ((canShow() || active.current.notificationSound) && events.size > 0) {
        // Sync supplies candidate IDs, not push-rule decisions. Only preview a message the
        // homeserver also identifies as an unread notification for this account.
        const request = new AbortController();
        const cancel = () => request.abort();
        signal.addEventListener('abort', cancel, { once: true });
        const deadline = window.setTimeout(cancel, 2000);
        const resp = await ct
          .requestAuthJSON(getNotifications({ searchParams: { limit: 20 } }), request.signal)
          .then((res) => parseMatrixResp<GetNotificationsOK>(res))
          .catch(() => undefined)
          .finally(() => {
            window.clearTimeout(deadline);
            signal.removeEventListener('abort', cancel);
          });
        exact = resp?.[1]?.notifications?.find(
          (n) =>
            matchesLiveNotification(n, events, eligible) &&
            !isLookingAt(n.room_id) &&
            thisRoomIsUnread(n.room_id)
        );
      }
      if (signal.aborted) return;
      const roomId = exact?.room_id;
      const eventId = exact?.event.event_id;
      const member = exact && ct.memberCache.getMember(exact.room_id, exact.event.sender);
      const preview =
        exact &&
        getWebPushNotification({
          type: exact.event.type,
          content: exact.event.content,
          sender_display_name:
            (member?.event.content as { displayname?: string } | undefined)?.displayname ??
            getMxIdLocalPart(exact.event.sender) ??
            exact.event.sender,
          room_name: ct.roomToName.read.get(exact.room_id),
        });
      const key = roomId && eventId && JSON.stringify([userId, roomId, eventId]);
      if (key && delivered.current.has(key)) return;
      const remember = () => {
        if (!key) return;
        delivered.current.add(key);
        if (delivered.current.size > 256) {
          const oldest = delivered.current.values().next().value;
          if (oldest) delivered.current.delete(oldest);
        }
      };
      if (roomId && eventId && preview && canCoordinate()) {
        // Use the shared registration even if the push status is still being checked.
        const result = await getWebPushRegistration()
          .then((registration) =>
            showForegroundNotification(
              registration,
              navigator.locks,
              { v: 1, recipient: userId, roomId, eventId },
              preview,
              () =>
                !signal.aborted &&
                canCoordinate() &&
                !isLookingAt(roomId) &&
                thisRoomIsUnread(roomId)
            )
          )
          .catch(() => undefined);
        if (result) {
          if (result !== 'skipped') remember();
          if (
            result === 'shown' &&
            !signal.aborted &&
            !isLookingAt(roomId) &&
            active.current.notificationSound
          )
            play();
          return;
        }
      }
      // Do not emit a separate count or sound when a push may still arrive for it.
      if (signal.aborted || active.current.hasBackgroundPush) return;
      if (roomId && eventId) {
        const visible = await getWebPushRegistration()
          .then((reg) => reg.getNotifications())
          .catch(() => []);
        if (
          signal.aborted ||
          active.current.hasBackgroundPush ||
          isLookingAt(roomId) ||
          !thisRoomIsUnread(roomId)
        )
          return;
        remember();
        if (visible.some((n) => matchesBackgroundNotification(n.data, userId, roomId, eventId)))
          return;
      } else if (document.hasFocus() || increased.every(([id]) => !thisRoomIsUnread(id))) {
        // Without an exact match keep the upstream unfocused-window count fallback.
        return;
      }
      if (active.current.notificationSound) play();
      if (!canShow()) return;
      const { count } = getRoomsTotalNotifications(active.current.unreads);
      tryNotify(() => {
        const notification = new window.Notification(
          preview?.title ?? (count === 1 ? 'New message' : `${count} new messages`),
          {
            icon: LogoSVG,
            badge: LogoSVG,
            body: preview ? preview.body : 'You have unread notifications in Cinny.',
            silent: true,
            tag: `cinny-messages:${userId}`,
          }
        );
        notification.onclick = () => {
          if (!window.closed) {
            if (roomId && eventId && ct.rooms.join.read.includes(roomId)) {
              active.current
                .navigateRoom(roomId, eventId)
                .catch(() => navigate(getInboxNotificationsPath()));
            } else navigate(getInboxNotificationsPath());
          }
          notification.close();
          if (shown.current?.notification === notification) shown.current = undefined;
        };
        shown.current?.notification.close();
        shown.current = { notification, displayedAt: Date.now() };
      });
    };
    deliver().catch(() => undefined);
  }, [canCoordinate, hasBackgroundPush, ct, current, navigate, play, userId]);

  return null;
}
