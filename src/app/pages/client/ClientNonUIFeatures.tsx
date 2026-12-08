/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { useNavigate } from 'react-router-dom';
import { useSetting } from '../../state/hooks/settings';
import {
  roomNotificationOwnerAtom,
  roomToNotificationsAtom,
} from '../../state/room/roomToNotifications';
import { useAppBadge } from '../../hooks/useAppBadge';
import { notificationPermission, setFavicon, tryNotify } from '../../utils/dom';
import LogoSVG from '../../../../public/res/svg/cinny.svg';
import LogoUnreadSVG from '../../../../public/res/svg/cinny-unread.svg';
import LogoHighlightSVG from '../../../../public/res/svg/cinny-highlight.svg';
import { getRoomsTotalNotifications } from '../../state/hooks/roomNotifications';
import { useClient } from '../../hooks/useClient';
import { getInboxInvitesPath } from '../pathUtils';
import InviteSound from '../../../../public/sound/invite.ogg';
import { DesktopMessageNotifications } from './DesktopMessageNotifications';
import { useSound } from '../../hooks/useSound';
import { isMobilePhone } from '../../utils/user-agent';
import { useClientConfig } from '../../hooks/useClientConfig';
import { useSession } from '../../hooks/useSessions';
import { supportsWebPush, useWebPushStatus } from '../../hooks/useWebPush';
import { getLegacyWebPush } from '../../../client/legacyWebPush';
import { getWebPushBindings } from '../../../client/webPushLifecycle';
import { usesBackgroundNotifications } from '../../../push/notificationChannel';
import { parseWebPushConfig } from '../../../push/webPush';

function SystemEmojiFeature() {
  const [twitterEmoji] = useSetting('twitterEmoji');

  if (twitterEmoji) {
    document.documentElement.style.setProperty('--font-emoji', 'Twemoji');
  } else {
    document.documentElement.style.setProperty('--font-emoji', 'Twemoji_DISABLED');
  }

  return null;
}

function PageZoomFeature() {
  const [pageZoom] = useSetting('pageZoom');

  if (pageZoom === 100) {
    document.documentElement.style.removeProperty('font-size');
  } else {
    document.documentElement.style.setProperty('font-size', `calc(1em * ${pageZoom / 100})`);
  }

  return null;
}

function NotificationIndicators() {
  const { userId } = useSession();
  const noticeOwner = useAtomValue(roomNotificationOwnerAtom);
  const roomToNotifications = useAtomValue(roomToNotificationsAtom);
  const { count, highlight } = useMemo(
    () => getRoomsTotalNotifications(roomToNotifications),
    [roomToNotifications]
  );
  const ready = noticeOwner === userId;
  useAppBadge(userId, ready ? count : undefined);

  useEffect(() => {
    if (ready && count > 0) {
      setFavicon(highlight ? LogoHighlightSVG : LogoUnreadSVG);
    } else {
      setFavicon(LogoSVG);
    }
  }, [count, highlight, ready]);

  return null;
}

type PageNotificationsProps = { backgroundOwnsDelivery: boolean };

function InviteNotifications({ backgroundOwnsDelivery }: PageNotificationsProps) {
  const ct = useClient();
  const navigate = useNavigate();

  const { play } = useSound(InviteSound);

  const prevInviteCount = useRef(ct.rooms.invite.read.length);
  const shown = useRef<Notification>();

  const [showNotifications] = useSetting('showNotifications');
  const [notificationSound] = useSetting('isNotificationSounds');

  const notify = useCallback(
    (count: number) => {
      const noti = new window.Notification('Invitation', {
        icon: LogoSVG,
        badge: LogoSVG,
        body: `You have ${count} new invitation request.`,
        silent: true,
        tag: `cinny-invites:${ct.session.userId}`,
      });
      shown.current?.close();
      shown.current = noti;

      noti.onclick = () => {
        if (!window.closed) navigate(getInboxInvitesPath());
        noti.close();
      };
    },
    [ct.session.userId, navigate]
  );

  useEffect(() => () => shown.current?.close(), []);

  useEffect(() => {
    const handleInvite = (invites: string[]) => {
      const prevCount = prevInviteCount.current;

      prevInviteCount.current = invites.length;
      if (!backgroundOwnsDelivery && invites.length > prevCount) {
        if (showNotifications && notificationPermission('granted')) {
          tryNotify(() => notify(invites.length - prevCount));
        }

        if (notificationSound && !isMobilePhone()) {
          play();
        }
      }
    };
    const unsub = ct.rooms.invite.subscribe(handleInvite);

    return unsub;
  }, [ct, backgroundOwnsDelivery, showNotifications, notificationSound, notify, play]);

  return null;
}

export function ClientNonUIFeatures() {
  const session = useSession();
  const { pushNotificationDetails } = useClientConfig();
  const webPushConfig = parseWebPushConfig(pushNotificationDetails);
  const supportsPush = supportsWebPush();
  // Also check accounts with routing disabled: routing metadata is not what enables delivery.
  const { data: pushStatus } = useWebPushStatus(webPushConfig, supportsPush);
  const backgroundOwnsDelivery = usesBackgroundNotifications(
    supportsPush && !!webPushConfig && notificationPermission('granted'),
    pushStatus,
    !!webPushConfig &&
      (getWebPushBindings(session).some((pusher) => pusher.app_id === webPushConfig.webPushAppID) ||
        !!getLegacyWebPush(session))
  );

  return (
    <>
      <SystemEmojiFeature />
      <PageZoomFeature />
      <NotificationIndicators />
      <InviteNotifications backgroundOwnsDelivery={backgroundOwnsDelivery} />
      <DesktopMessageNotifications
        hasBackgroundPush={backgroundOwnsDelivery}
        coordinateForeground={webPushConfig?.clickRouting === true}
      />
    </>
  );
}
